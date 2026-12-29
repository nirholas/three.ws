/*
 * @three-ws/companion
 *
 *   createCompanionClient()     send messages to the companion API, stream deliveries back
 *   scoreByRules() / decide()   judge a message locally, with no key and no network
 *   createCompanionStage()      show and speak deliveries on a web page
 */

export { createCompanionClient, CompanionError, readSse } from './client.js';
export { createCompanionStage, holdMsFor } from './stage.js';
export {
	scoreByRules,
	defaultLine,
	decide,
	inQuietHours,
	shorten,
	minutesUntil,
	clampScore,
	LANE_BASELINE,
	DEFAULT_BASELINE,
} from './triage-rules.js';

// Kept equal to package.json by a test.
export const VERSION = '0.1.0';
