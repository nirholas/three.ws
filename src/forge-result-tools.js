// Every Forge tool that works on a finished model, in one module.
//
// Each tool builds its own panel and listens for `forge:model-ready` (see
// src/forge.js). None of them has anything to do before a model exists, so the
// Forge page loads this module after first paint through
// src/forge-tools-loader.js instead of shipping the tools in its entry chunk.
// Importing them together keeps the load all-or-nothing: either every tool is
// in and hears the replayed model, or none is and the next model retries.
//
// The order matches the order the page used to list them as module scripts,
// which is the order their buttons are added to the result toolbar.

import './forge-refine.js';
import './forge-rig.js';
import './forge-materials.js';
import './forge-conversational-refine.js';
import './forge-region-edit.js';
import './forge-stylize.js';
import './forge-optimize.js';
import './forge-segment.js';
import './forge-gameready.js';
import './forge-hero-clip.js';
import './forge-export.js';
import './forge-reel.js';
import './forge-more-like-this.js';
// Last: it points at the panels the tools above have just built.
import './forge-improve.js';
