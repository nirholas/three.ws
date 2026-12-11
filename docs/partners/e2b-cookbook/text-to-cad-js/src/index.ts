import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { ALL_TRAFFIC, CommandExitError, Sandbox, SandboxNotRunningError, SandboxUnreachableError, TimeoutError } from "e2b";
import { templateName } from "./template";

// Text to CAD with a repair loop. Claude writes a build123d program, the
// OpenCascade kernel builds it inside an E2B sandbox, and when the kernel
// rejects it the real error (kind, message, failing line) goes back to Claude
// for another try. The part only reaches your disk once the kernel accepts it.

const MODEL = "claude-opus-5-5";
const MAX_ATTEMPTS = 4;
const BUILD_TIMEOUT_MS = 120_000;
const TEMPLATE = process.env.E2B_TEMPLATE ?? `${templateName}-dev`;
const OUT_DIR = path.resolve("out");

const SYSTEM = `You write build123d 0.13 Python programs that build one mechanical part on the OpenCascade kernel.

- Units are millimetres. Start with \`from build123d import *\`.
- Declare the key dimensions as named constants at the top, so the part is easy to resize.
- Assign the finished solid to a variable named \`result\`.
- Every feature must touch or overlap the main body, so the part is one connected solid.
- Prefer simple, robust operations. Keep fillets smaller than the edges they round.
- Reply with the whole program in a single \`\`\`python code block and nothing else.`;

type Verdict =
  | { ok: true; size_mm: [number, number, number]; volume_mm3: number; solids: number; files: string[] }
  | { ok: false; kind: string; message: string; line: number | null };

function programFrom(message: Anthropic.Beta.BetaMessage): string | null {
  const text = message.content
    .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n");
  return text.match(/```(?:python)?\s*\n([\s\S]*?)```/)?.[1]?.trim() ?? null;
}

async function build(sbx: Sandbox, code: string): Promise<Verdict> {
  await sbx.files.write("/home/user/part.py", code);
  try {
    // run_cad.py exits 0 and prints the verdict as its last line; the
    // program's own prints come before it.
    const run = await sbx.commands.run("python3 /home/user/run_cad.py", { timeoutMs: BUILD_TIMEOUT_MS });
    const last = run.stdout.trim().split("\n").at(-1) ?? "";
    return JSON.parse(last) as Verdict;
  } catch (err) {
    // A lost sandbox is our problem, not the program's: stop the run.
    if (err instanceof SandboxNotRunningError || err instanceof SandboxUnreachableError) throw err;
    // A hang or a kernel crash is the program's problem: let Claude fix it.
    if (err instanceof TimeoutError) {
      return { ok: false, kind: "timeout", message: `The build ran past ${BUILD_TIMEOUT_MS / 1000} s. Simplify the geometry.`, line: null };
    }
    if (err instanceof CommandExitError) {
      const detail = err.stderr.trim().split("\n").slice(-5).join("\n") || `exit code ${err.exitCode}`;
      return { ok: false, kind: "crash", message: `The kernel process died: ${detail}`, line: null };
    }
    if (err instanceof SyntaxError) {
      return { ok: false, kind: "crash", message: "The build ended without a verdict.", line: null };
    }
    throw err;
  }
}

async function main() {
  const request = process.argv.slice(2).join(" ") || "A wall-mounted phone holder with two countersunk screw holes";
  const client = new Anthropic();
  // The generated program gets no network: no outbound traffic, nothing exposed.
  const sbx = await Sandbox.create(TEMPLATE, {
    timeoutMs: 10 * 60_000,
    network: { denyOut: [ALL_TRAFFIC], allowPublicTraffic: false, exposeLocalhostPorts: false },
  });
  console.log(`sandbox ${sbx.sandboxId} (template ${TEMPLATE})`);
  console.log(`request: ${request}\n`);

  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: `Build this part: ${request}` }];

  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        output_config: { effort: "high" },
        // If a safety classifier declines, the API retries on a fallback model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: SYSTEM,
        messages,
      });
      if (response.stop_reason === "refusal") {
        throw new Error(`Claude declined the request: ${response.stop_details?.explanation ?? "no reason given"}`);
      }
      // Keep the whole reply, thinking blocks included, for the next turn.
      messages.push({ role: "assistant", content: response.content });

      const code = programFrom(response);
      const verdict: Verdict = code
        ? await build(sbx, code)
        : { ok: false, kind: "format", message: "The reply had no ```python code block.", line: null };

      if (verdict.ok) {
        await fs.mkdir(OUT_DIR, { recursive: true });
        await fs.writeFile(path.join(OUT_DIR, "part.py"), code!);
        for (const file of verdict.files) {
          const bytes = await sbx.files.read(`/home/user/out/${file}`, { format: "bytes" });
          await fs.writeFile(path.join(OUT_DIR, file), bytes);
        }
        const [x, y, z] = verdict.size_mm;
        console.log(`attempt ${attempt}: kernel accepted the part`);
        console.log(`  ${x} x ${y} x ${z} mm, ${verdict.volume_mm3} mm3, ${verdict.solids} solid(s)`);
        console.log(`  wrote ${["part.py", ...verdict.files].map((f) => path.join("out", f)).join(", ")}`);
        return;
      }

      const where = verdict.line ? ` at line ${verdict.line}` : "";
      console.log(`attempt ${attempt}: kernel rejected it (${verdict.kind}${where}): ${verdict.message}`);
      messages.push({
        role: "user",
        content:
          `The kernel rejected the program.\nkind: ${verdict.kind}\nline: ${verdict.line ?? "unknown"}\nerror: ${verdict.message}\n\n` +
          "Fix the failing feature and reply with the whole corrected program.",
      });
    }
    throw new Error(`The part did not build in ${MAX_ATTEMPTS} attempts. Try describing its shape and key dimensions more concretely.`);
  } finally {
    await sbx.kill();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
