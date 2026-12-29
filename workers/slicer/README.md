# slicer

Turns an STL into G-code for one named printer. It runs an unmodified [OrcaSlicer](https://github.com/OrcaSlicer/OrcaSlicer) with OrcaSlicer's own printer profiles, then reads the G-code back and refuses it if something looks unsafe.

## Run it

The image is for x86-64 only. It needs no network access once it is built.

```bash
docker build -t slicer-worker workers/slicer
docker run --rm -p 8080:8080 -e API_KEY=dev slicer-worker

curl "http://localhost:8080/slice?printer=prusa-mk4s&material=pla" \
  -H 'Authorization: Bearer dev' --data-binary @part.stl -o part.gcode
```

The body is a binary STL in millimetres. `material` is `pla` or `petg`. Add `supports=0` to slice without supports.

The `x-slice-report` response header is JSON with `time_s`, `filament_g`, `layers`, `nozzle_c`, `bed_c` and `size_mm`.

Errors look like `{ "error": { "kind": "fit", "message": "..." } }`. `kind` is `request`, `fit`, `thin`, `timeout`, `slicer`, `unsafe` or `busy`.

`GET /health` lists the printers and materials.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `API_KEY` | required | The key callers must send |
| `MAX_CONCURRENT` | `2` | Files sliced at once. More get a `503`. |
| `SLICE_TIMEOUT_S` | `75` | Time allowed for one file |

## Safety check

[gcode_check.py](gcode_check.py) refuses a file that:

- heats the nozzle past 300 °C or the bed past 110 °C, or misses the bed temperature the profile asks for
- prints off the bed or above the printer's height limit
- does not match the size of the STL
- leaves a heater on at the end

It is a second check, not a guarantee. Watch the first layers of a print.

## Printers

[profiles.py](profiles.py) lists the printers. To add one, add its id and the name of its OrcaSlicer preset. The image build slices a test part on every printer in both materials and stops if one fails.

Bambu Lab printers are not included, because they take jobs from Bambu Studio rather than plain G-code.

To update OrcaSlicer, change `ORCA_VERSION` and the two checksums in the [Dockerfile](Dockerfile) and build again.

## Tests

`python3 test_gcode_check.py` runs anywhere. `test_slice.py` needs OrcaSlicer, so it runs during the image build.

## Licence of OrcaSlicer

OrcaSlicer is licensed under the [AGPL-3.0](https://github.com/OrcaSlicer/OrcaSlicer/blob/main/LICENSE.txt). It is downloaded when you build the image and is not part of this repository.
