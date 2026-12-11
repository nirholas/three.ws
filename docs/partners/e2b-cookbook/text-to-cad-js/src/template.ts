import path from "node:path";
import { fileURLToPath } from "node:url";
import { Template } from "e2b";

export const templateName = "text-to-cad";

// build123d on OpenCascade, plus the runner that turns a program into a
// verdict and a STEP/STL pair. OpenCascade links against the GL and X
// libraries even when nothing is drawn, so they are installed too.
export const template = Template({ fileContextPath: path.dirname(fileURLToPath(import.meta.url)) })
  .fromPythonImage("3.11")
  .aptInstall(["libgl1", "libglib2.0-0", "libgomp1", "libxrender1", "libxext6", "libsm6"])
  .pipInstall(["build123d==0.13.0", "cadquery-ocp-novtk==8.0.1.1.0"])
  .copy("run_cad.py", "/home/user/run_cad.py")
  // Import the kernel once at build time, so a broken wheel fails the build
  // instead of the first design.
  .runCmd('python3 -c "import build123d; build123d.Box(1, 1, 1)"');
