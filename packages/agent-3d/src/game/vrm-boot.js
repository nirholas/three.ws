// Side-effect module: wires pixiv/three-vrm (MIT) in as the reference VRM
// implementation for every GLTFLoader in the app that calls installVrmPlugin().
// Import this once, for its side effect only, from each entry point that loads
// avatars or props. Keeping the registration here, instead of inside
// src/game/vrm-loader.js itself, keeps that module importable on its own
// without the three-vrm dependency.
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { setVrmPluginFactory } from './vrm-loader.js';

setVrmPluginFactory((parser) => new VRMLoaderPlugin(parser), { VRMUtils });
