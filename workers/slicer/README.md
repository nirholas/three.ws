# Slicer worker

Turns one print plate into G-code for one named printer. It is what "Print without a slicer" on [/print](https://three.ws/print) and `POST /api/print/slice` use.

It runs an unmodified release of [OrcaSlicer](https://github.com/OrcaSlicer/OrcaSlicer) as a separate program, with the printer profiles from the same release.

## API

`POST /slice?printer=<id>&material=pla|petg&supports=1`, with a binary STL in millimetres as the body and `Authorization: Bearer <API_KEY>`.

- `200`: the G-code. The `x-slice-report` header is JSON with `time_s`, `filament_g`, `layers`, `nozzle_c`, `bed_c` and `size_mm`.
- Anything else: `{ "error": { "kind", "message" } }`. `kind` is `request`, `fit`, `thin`, `timeout`, `slicer`, `unsafe` or `busy`. The site shows the message of a `422` to the person printing.

`GET /health` lists the printers and materials.

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The bearer key |
| `MAX_CONCURRENT` | `2` | Plates sliced at once. More get `503`. |
| `SLICE_TIMEOUT_S` | `75` | Time allowed for one plate |

## Safety check

G-code moves a real machine, so every file is read back before it leaves ([gcode_check.py](gcode_check.py)). A file is refused when it heats past 300 °C at the nozzle or 110 °C at the bed, asks for a different bed temperature than the profile, prints outside the bed or above the height limit, does not match the size of the plate that came in, or leaves a heater on at the end.

## Printers

[profiles.py](profiles.py) names the printers and builds one complete profile for each. Their ids must match `api/_lib/print/printers.js`. Bambu Lab printers are left out: they take jobs from Bambu Studio, not plain G-code.

To add a printer, add it in both files. The image build slices a test part for every printer in PLA and PETG, and stops if one fails the check.

## Update OrcaSlicer

Change `ORCA_VERSION` and the two checksums in the [Dockerfile](Dockerfile), then build. The same tests run.

## Run it

On the server: `sudo bash /opt/three-ws/slicer.sh up` ([deploy/oracle](../../deploy/oracle/README.md#slicer)). The container has no internet access, a read-only disk and no secret but its own key. The image is for x86-64 only.

## Licence

OrcaSlicer is licensed under the [AGPL-3.0](https://github.com/OrcaSlicer/OrcaSlicer/blob/main/LICENSE.txt). It is downloaded when the image is built, is not changed, and is not part of this repository. Its source for the version in use is the release tag named in the Dockerfile. If you change OrcaSlicer itself, the AGPL asks you to offer your changed source to the people who use it over the network.
