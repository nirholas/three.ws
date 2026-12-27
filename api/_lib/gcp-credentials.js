// Whether this deployment has any way to get a Google Cloud access token.
//
// GOOGLE_CLOUD_PROJECT names a project; it is not a credential. The Vertex
// rungs of the LLM chain (llm.js) and their health probes (llm-health.js) used
// to switch on whenever the project was set, so the Oracle server (project set,
// no credentials since the Google billing account closed on 2026-12-10) put a
// Vertex rung in every chain that could only fail its token exchange, and the
// health report counted that rung as a failing provider.
//
// This answers synchronously from what gcp-auth.js's token minting would use,
// in the same order:
//   1. GCP_SERVICE_ACCOUNT_JSON (an empty or `""` value is not a key)
//   2. the metadata server, detectable on Cloud Run (K_SERVICE) or where
//      GCE_METADATA_HOST is set (the standard variable Google's libraries read)
//   3. Application Default Credentials: GOOGLE_APPLICATION_CREDENTIALS, or the
//      file `gcloud auth application-default login` leaves in the home folder
//
// A plain GCE VM without GCE_METADATA_HOST is not detected; set that variable
// there (any value, e.g. metadata.google.internal) to keep the Vertex rungs.
// No imports, so it loads everywhere env.js does, edge runtimes included.

const ADC_RELATIVE_PATH = '.config/gcloud/application_default_credentials.json';

function read(source, name) {
	const v = source?.[name];
	return typeof v === 'string' ? v.trim() : '';
}

function adcFileExists(source) {
	const home = read(source, 'HOME') || read(source, 'USERPROFILE');
	if (!home) return false;
	try {
		const fs = globalThis.process?.getBuiltinModule?.('node:fs');
		return Boolean(fs?.existsSync?.(`${home}/${ADC_RELATIVE_PATH}`));
	} catch {
		return false;
	}
}

/** True when a Google Cloud token can plausibly be minted here. Never throws. */
export function gcpCredentialsAvailable(source = globalThis.process?.env || {}) {
	const sa = read(source, 'GCP_SERVICE_ACCOUNT_JSON');
	if (sa && sa !== '""') return true;
	if (read(source, 'K_SERVICE') || read(source, 'GCE_METADATA_HOST')) return true;
	if (read(source, 'GOOGLE_APPLICATION_CREDENTIALS')) return true;
	return adcFileExists(source);
}

/** True when the Vertex Gemini rung can run: a project and a credential. */
export function vertexGeminiConfigured(source = globalThis.process?.env || {}) {
	return Boolean(read(source, 'GOOGLE_CLOUD_PROJECT')) && gcpCredentialsAvailable(source);
}

/**
 * True when the Vertex text-to-image rung can run: a project, a credential, and
 * VERTEX_IMAGEN_ENABLED not switched off (0/false/no/off; unset means on). The
 * ladder (text-to-image.js), its health view (image-rung-breaker.js) and the
 * image-lane report (ai-image-lanes.js) all read this one gate, so a rung that
 * could only fail its token exchange is unconfigured everywhere, not a tripped
 * breaker.
 */
export function vertexImageConfigured(source = globalThis.process?.env || {}) {
	if (/^(0|false|no|off)$/i.test(read(source, 'VERTEX_IMAGEN_ENABLED'))) return false;
	return vertexGeminiConfigured(source);
}
