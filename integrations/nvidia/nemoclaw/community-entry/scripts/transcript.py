# SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
# SPDX-License-Identifier: Apache-2.0
"""Print an OpenClaw conversation from a NemoClaw sandbox as a readable,
redacted Markdown transcript.

Runs inside the sandbox (Python 3.14, standard library only), where OpenClaw
keeps its native conversation store under /sandbox/artifacts:

    nemoclaw osh -- sandbox exec -n openclaw --no-tty -- \
        sh -c 'cat > /tmp/transcript.py' < scripts/transcript.py
    nemoclaw osh -- sandbox exec -n openclaw --no-tty -- \
        python3 /tmp/transcript.py [SESSION_ID] > transcript.md

With no SESSION_ID it prints the most recent conversation. The session id is
also in the invoke result, at result.session_ref.session_id.

Redacted: bearer credentials, OpenShell credential placeholders, three.ws and NVIDIA
API keys, and three.ws job credentials (bearer-like, valid for days). Kept: every
message, tool call, tool result status and model endpoint error, in order.
"""

import json
import os
import re
import sqlite3
import sys

AGENT = 'three-ws-3d'
DB = os.environ.get('TRANSCRIPT_DB') or f'/sandbox/artifacts/.fabric/state/nvidia.fabric.openclaw/{AGENT}/agents/default/agent/openclaw-agent.sqlite'
KEEP = ('status', 'phase', 'stage', 'progress', 'eta_seconds', 'glbUrl', 'glb_url', 'failure_code',
        'limit', 'error', 'message', 'code', 'triangles', 'tier', 'backend')
REDACT = [
    (re.compile(r'f1\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}'), 'f1.<job credential>'),
    (re.compile(r'Bearer [A-Za-z0-9._:-]{8,}'), 'Bearer <redacted>'),
    (re.compile(r'openshell:resolve:[A-Za-z0-9._:-]+'), 'openshell:resolve:<placeholder>'),
    (re.compile(r'sk_(live|test)_[A-Za-z0-9_]+'), '<three.ws key>'),
    (re.compile(r'nvapi-[A-Za-z0-9_-]+'), '<nvidia key>'),
]


def clean(text):
    # The repository this ships in bans the em and en dash glyphs; the model's
    # own dashes become a plain hyphen, the transcript's only edit to its words.
    text = text.replace('\u2014', '-').replace('\u2013', '-')
    for pattern, repl in REDACT:
        text = pattern.sub(repl, text)
    return text


def tool_payload(text):
    """The tool name and the fields that matter from an MCP tool result OpenClaw wrapped as external content."""
    start = text.find('{', text.find('---\n'))
    if start < 0:
        return 'dispatch_action', clean(text.strip())[:600]
    try:
        wrapped, _ = json.JSONDecoder().raw_decode(text[start:])
    except json.JSONDecodeError:
        return 'dispatch_action', clean(text[start:])[:600]
    name = str((wrapped.get('tool') or {}).get('name', 'dispatch_action')).rsplit('__', 1)[-1]
    result = wrapped.get('result') or {}
    fields, notes = {}, []
    for part in result.get('content') or []:
        body = part.get('text', '')
        if body.startswith('structuredContent:\n'):
            try:
                structured = json.loads(body.split('\n', 1)[1])
            except json.JSONDecodeError:
                continue
            fields.update({k: structured[k] for k in KEEP if k in structured})
            if 'job_id' in structured or 'jobId' in structured:
                fields['job_id'] = structured.get('job_id') or structured.get('jobId')
        elif body:
            notes.append(body)
    if result.get('isError'):
        fields['isError'] = True
    out = json.dumps(fields, ensure_ascii=False) if fields else ''
    if notes and not fields:
        out = ' '.join(notes)[:600]
    return name, clean(out)


def rows(session):
    db = sqlite3.connect(f'file:{DB}?mode=ro', uri=True)
    if session is None:
        found = db.execute('select session_id from transcript_events order by created_at desc, seq desc limit 1').fetchone()
        if not found:
            sys.exit('no conversation in ' + DB)
        session = found[0]
    query = 'select seq, event_json, event_zstd from transcript_events where session_id = ? order by seq'
    for _seq, ej, ez in db.execute(query, (session,)):
        if ej is None:
            from compression import zstd  # Python 3.14; OpenClaw compresses older events
            ej = zstd.decompress(ez)
        event = json.loads(ej)
        if event.get('type') == 'message':
            yield session, event


def main():
    session = sys.argv[1] if len(sys.argv) > 1 else None
    lines, pending_error, header = [], None, None
    for sid, event in rows(session):
        header = header or (sid, event['timestamp'])
        msg, at = event['message'], event['timestamp'][11:19]
        if msg.get('errorMessage'):
            err = clean(msg['errorMessage'])[:200]
            if pending_error and pending_error[1] == err:
                pending_error[2] += 1
            else:
                if pending_error:
                    lines.append(f'- `{pending_error[0]}` model endpoint error, x{pending_error[2]}: `{pending_error[1]}`')
                pending_error = [at, err, 1]
            continue
        if pending_error:
            lines.append(f'- `{pending_error[0]}` model endpoint error, x{pending_error[2]}: `{pending_error[1]}`')
            pending_error = None
        content = msg.get('content') or []
        if isinstance(content, str):
            content = [{'type': 'text', 'text': content}] if content else []
        role = msg.get('role')
        for part in content:
            kind = part.get('type')
            if role == 'user' and kind == 'text':
                lines.append(f'- `{at}` **user:** {clean(part["text"])}')
            elif role == 'assistant' and kind == 'text' and part['text'].strip():
                text = clean(part['text'].strip()).replace('\n', '\n  > ')
                lines.append(f'- `{at}` **agent:**\n  > {text}')
            elif role == 'assistant' and kind == 'toolCall':
                args = part.get('arguments') or {}
                if part.get('name') == 'dispatch_action':
                    name = str(args.get('id', '')).rsplit('__', 1)[-1]
                    lines.append(f'- `{at}` **agent calls MCP tool `{name}`** `{clean(json.dumps(args.get("args", {}), ensure_ascii=False))}`')
                elif part.get('name') == 'write':
                    lines.append(f'- `{at}` **agent writes** `{args.get("path")}`:\n\n```js\n{clean(args.get("content", ""))}\n```\n')
                else:
                    lines.append(f'- `{at}` **agent runs `{part.get("name")}`** `{clean(json.dumps(args, ensure_ascii=False))[:800]}`')
            elif role == 'toolResult' and kind == 'text':
                tool = msg.get('toolName')
                if tool == 'dispatch_action':
                    tool, body = tool_payload(part['text'])
                else:
                    body = clean(part['text'].strip())[:800]
                lines.append(f'- `{at}` result of `{tool}`: `{body}`' if '\n' not in body else f'- `{at}` result of `{tool}`:\n\n```\n{body}\n```\n')
    if pending_error:
        lines.append(f'- `{pending_error[0]}` model endpoint error, x{pending_error[2]}: `{pending_error[1]}`')
    if header is None:
        sys.exit('no messages for that session')
    print(f'Session `{header[0]}`, first message {header[1]}, agent `{AGENT}` (OpenClaw).\n')
    print('\n'.join(lines))


if __name__ == '__main__':
    main()
