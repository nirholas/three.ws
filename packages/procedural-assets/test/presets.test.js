import { BUILDING_PRESETS, SPECIES } from '../src/index.js';
import { testPresets } from './helpers.js';

testPresets([...SPECIES.filter((s) => !['tree', 'palm'].includes(s.params.kind)), ...BUILDING_PRESETS]);
