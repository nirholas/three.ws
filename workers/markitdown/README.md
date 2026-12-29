# markitdown

Turns Word (`.docx`), PowerPoint (`.pptx`), Excel (`.xlsx`), PDF and Outlook (`.msg`) files into Markdown. A small service around [Microsoft MarkItDown](https://github.com/microsoft/markitdown).

## Run it

```bash
docker build -t markitdown-worker workers/markitdown
docker run --rm -p 8080:8080 -e API_KEY=dev markitdown-worker

curl http://localhost:8080/convert \
  -H 'Authorization: Bearer dev' \
  -H 'X-File-Name: brief.pdf' \
  -H 'Content-Type: application/pdf' \
  --data-binary @brief.pdf
```

The body is the raw file, up to 25 MB. `X-File-Name` is the original file name, URL-encoded.

```json
{
  "markdown": "# Returns policy\n...",
  "metadata": { "kind": "pdf", "title": "Returns policy", "pages": 2, "words": 92, "chars": 611, "truncated": false },
  "file": { "name": "brief.pdf", "kind": "pdf", "bytes": 31544, "sha256": "..." }
}
```

`metadata` has `pages` for PDF, `slides` for PowerPoint and `sheets` for Excel. Markdown is cut at 2,000,000 characters, and `truncated` says so.

Errors look like `{ "error": "type_mismatch", "message": "..." }`:

| Status | Reason |
|---|---|
| 400 | No file name, an empty, broken or encrypted file, or a zip bomb |
| 401 | Missing or wrong key |
| 413 | The file is over 25 MB |
| 415 | An unsupported type, or contents that do not match the file name |
| 422 | No text found, too complex, or too slow |

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `MAX_CONCURRENT` | `2` | Conversions running at once |
| `CONVERT_TIMEOUT_SECONDS` | `45` | Time allowed for one file |
| `CONVERT_MEMORY_BYTES` | 3 GiB | Memory allowed for one file |

## Safety

The file type is read from the contents, not the name ([policy.py](policy.py)). Each conversion runs in its own process with limits on memory and time, and with Python's network functions switched off ([convert.py](convert.py)). Native code is not covered by that switch, so block outbound network access on the container as well if you accept files from strangers.

## Tests

```bash
pip install -r requirements.txt
python test_policy.py
python test_convert.py
```

The image build runs both.
