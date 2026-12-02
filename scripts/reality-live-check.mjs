// Feeds a live /extract response through scanToPlan and writeIfc, prints spans and writes the IFC.
// node scripts/reality-live-check.mjs extract.json out.ifc   (then scripts/reality-validate-ifc.py out.ifc)
import fs from 'node:fs';
import crypto from 'node:crypto';
import { scanToPlan, faceSpans } from '../src/reality/scan-to-plan.js';
import { writeIfc, ifcGuid } from '../src/reality/ifc-writer.js';
const ex = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const r = scanToPlan(ex);
console.log(JSON.stringify({ walls: r.plan.walls.length, rooms: r.rooms.length, spans: faceSpans(r.plan, ex.raster) }));
const guid = () => ifcGuid(crypto.randomBytes(16));
fs.writeFileSync(process.argv[3], writeIfc({ plan: r.plan, rooms: r.rooms, toWorld: r.toWorld, upAxis: r.upAxis, floorHeight: r.floorHeight, ceilingHeight: r.ceilingHeight, pixelM: ex.raster.pixel_m, name: 'live-check', guid }));
