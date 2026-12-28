# @three-ws/printer-mcp

`@three-ws/printer-mcp` is a Model Context Protocol (MCP) server that lets an AI app look at the 3D printer you have at home, put a print file on it and, if you allow it, start the print.

It runs on a computer on the same network as your printer and talks to the printer directly. Your printer's address and key stay on that computer.

## Printers

| Software on the printer | Examples | Key |
|---|---|---|
| Klipper with Moonraker | Anything you open in Mainsail or Fluidd | Usually none |
| OctoPrint | Any printer with an OctoPrint box | Settings, Application Keys |
| PrusaLink | Prusa MK4, MK3.9, MINI, XL, CORE One | Printer menu, Settings, Network, PrusaLink password |

It works out which one you have. Bambu Lab and Elegoo printers use their own closed connections and are not supported: open the file in their app instead.

## Set it up

You need Node `^22.20.0 || >=24.5.0`.

**Claude Code**

```bash
claude mcp add printer -e PRINTER_URL=http://192.168.1.50 -- npx -y @three-ws/printer-mcp
```

**Claude Desktop, Cursor and other apps with a JSON config**

```json
{
  "mcpServers": {
    "printer": {
      "command": "npx",
      "args": ["-y", "@three-ws/printer-mcp"],
      "env": { "PRINTER_URL": "http://192.168.1.50", "PRINTER_API_KEY": "" }
    }
  }
}
```

To run it from this repository instead, use `node packages/printer-mcp/src/index.js`.

| Setting | Needed | What it is |
|---|---|---|
| `PRINTER_URL` | yes | The address you use to open your printer. Plain `http` works at home only. |
| `PRINTER_API_KEY` | if your printer asks | The key from the table above. |
| `PRINTER_ALLOW_START` | no | Set it to `1` to let the AI app start prints and carry on after a pause. |

## Who presses print

A printer gets hot and moves by itself, so by default the AI app cannot start one. It puts the file on the printer, and you press print there. No tool argument changes that; only `PRINTER_ALLOW_START=1`, which you set yourself.

With starts allowed, the app is told to ask you before every start whether the plate is empty. It can start only a file it checked and sent itself. Pausing and stopping always work.

Every file is read before it is sent. It is refused when it:

- prints outside the printer's bed (PrusaLink does not say how big the bed is, so there the answer tells you which printer the file was made for)
- heats the nozzle above 350 C or the bed above 130 C
- updates firmware or changes saved settings
- prints nothing at all

This catches files made for another printer. It does not prove a file is safe, so watch the first layer.

## Tools

| Tool | What it does |
|---|---|
| `printer_status` | Idle, printing, paused, finished or in trouble, with temperatures, progress and time left |
| `check_print_file` | Reads a G-code file and says whether it suits this printer |
| `send_print_file` | Checks the file and puts it on the printer, without starting it |
| `start_print` | Starts a file it sent, if you allowed starts |
| `pause_print` | Pauses the print |
| `resume_print` | Carries on after a pause, if you allowed starts |
| `cancel_print` | Stops the print for good |

`file` is an `https` link to a `.gcode` file or the path of one on the same computer.

## From an idea to a print

Add the [three.ws 3D server](https://three.ws/docs/mcp) next to this one, then ask:

> Make a small desk dragon, 60 mm tall, on a stand that says Mia, and send it to my printer.

The app makes the model, fits it to your printer with `prepare_print_job`, shows you a preview link, makes the G-code with `slice_print_plate`, and sends it with `send_print_file`.

## Test

```bash
npx vitest run packages/printer-mcp
```

## License

Apache-2.0
