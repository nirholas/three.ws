// The error CAD Forge raises for a builder, writer or request failure. Its own
// module so the builders (forge.js, e2b-builder.js) can share it without
// importing each other.

export class CadForgeError extends Error {
	constructor(code, message, status = 502, detail = null) {
		super(message);
		this.code = code;
		this.status = status;
		this.detail = detail;
	}
}
