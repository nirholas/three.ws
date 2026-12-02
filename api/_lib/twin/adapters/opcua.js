// OPC UA adapter, on `node-opcua` (MIT).
//
// Tag ids are OPC UA NodeId strings: `ns=2;s=Boiler.Pressure`, `ns=1;i=1042`.
//
// What it does, in the order a plant person would ask:
//   * endpoint discovery: connect() negotiates against the endpoints the server
//     publishes; a requested security mode the server does not offer fails with
//     a message naming what it does offer
//   * security modes None, Sign and SignAndEncrypt, anonymous or user/password
//   * address-space browse, one level at a time, from `RootFolder`/`i=85` or any
//     node id; variables come back as tags, folders and objects as containers
//   * monitored items with an absolute deadband, so a noisy float does not drown
//     the page; the deadband is applied by the server, not by us
//   * method calls (callMethod), gated by the bridge exactly like writes
//   * reconnect: node-opcua owns the session and re-creates it; this adapter
//     reports connection_lost and connection_reestablished as disconnected and
//     connected, and the bridge re-asserts the subscription
//
// Staleness is link-based (defaultStaleMs null): a server only publishes on
// change, so silence from a steady pressure is not a fault. A monitored value
// whose OPC UA status is Bad is reported with quality `bad`.

import {
	AttributeIds,
	BrowseDirection,
	ClientMonitoredItem,
	ClientSubscription,
	DataChangeFilter,
	DataChangeTrigger,
	DataType,
	DeadbandType,
	MessageSecurityMode,
	NodeClass,
	OPCUAClient,
	resolveNodeId,
	SecurityPolicy,
	TimestampsToReturn,
	UserTokenType,
	Variant,
} from 'node-opcua';

import { TWIN_ERR, TwinAdapter, TwinError } from '../adapter.js';

const CONNECT_TIMEOUT_MS = 15_000;
const BROWSE_MAX = 500;
const OBJECTS_FOLDER = 'i=85';

const MODES = { None: MessageSecurityMode.None, Sign: MessageSecurityMode.Sign, SignAndEncrypt: MessageSecurityMode.SignAndEncrypt };

function dataTypeName(dt) {
	if (dt === undefined || dt === null) return 'unknown';
	const name = DataType[dt] || 'unknown';
	if (name === 'Boolean') return 'boolean';
	if (name === 'String' || name === 'LocalizedText') return 'string';
	return /Int|Float|Double|Byte/.test(name) ? 'number' : name.toLowerCase();
}

export class OpcUaAdapter extends TwinAdapter {
	#cfg;
	#client = null;
	#session = null;
	#subscription = null;
	#closed = false;
	#dataTypes = new Map();

	/**
	 * @param {object} config
	 * @param {string} config.endpointUrl `opc.tcp://host:port/path`, host already pinned by the dial guard
	 * @param {'None'|'Sign'|'SignAndEncrypt'} [config.securityMode]
	 * @param {string} [config.securityPolicy] e.g. `Basic256Sha256`; defaults to Basic256Sha256 when a mode is set
	 * @param {string} [config.username]
	 * @param {string} [config.password]
	 * @param {number} [config.publishingIntervalMs]
	 * @param {number} [config.samplingIntervalMs]
	 * @param {boolean} [config.trustServerCertificate] accept an unknown server certificate (off by default)
	 */
	constructor(config) {
		super('opcua');
		if (!config?.endpointUrl || !/^opc\.tcp:\/\//i.test(config.endpointUrl)) {
			throw new TwinError(TWIN_ERR.BAD_CONFIG, 'An OPC UA twin needs an endpoint like opc.tcp://host:4840.');
		}
		if (config.securityMode && !MODES[config.securityMode]) {
			throw new TwinError(TWIN_ERR.BAD_CONFIG, 'securityMode must be None, Sign or SignAndEncrypt.');
		}
		this.#cfg = config;
	}

	get defaultStaleMs() {
		return null;
	}

	async connect() {
		const c = this.#cfg;
		const mode = MODES[c.securityMode || 'None'];
		const secure = mode !== MessageSecurityMode.None;
		const client = OPCUAClient.create({
			applicationName: 'three.ws twin',
			clientName: 'three.ws-twin',
			securityMode: mode,
			securityPolicy: secure ? SecurityPolicy[c.securityPolicy || 'Basic256Sha256'] : SecurityPolicy.None,
			endpointMustExist: false,
			connectionStrategy: { initialDelay: 500, maxDelay: 5_000, maxRetry: 1_000_000 },
			keepSessionAlive: true,
			requestedSessionTimeout: 60_000,
		});
		if (c.trustServerCertificate && client.clientCertificateManager) {
			client.clientCertificateManager.automaticallyAcceptUnknownCertificate = true;
		}
		this.#client = client;
		client.on('connection_lost', () => !this.#closed && this._setConnected(false, 'The OPC UA connection was lost. Reconnecting.'));
		client.on('connection_reestablished', () => !this.#closed && this._setConnected(true));

		let timer;
		try {
			await Promise.race([
				client.connect(c.endpointUrl),
				new Promise((_, reject) => {
					timer = setTimeout(() => reject(new TwinError(TWIN_ERR.CONNECT_FAILED, `The OPC UA server at ${c.endpointUrl} did not answer within ${CONNECT_TIMEOUT_MS / 1000} seconds.`)), CONNECT_TIMEOUT_MS);
				}),
			]);
			const userIdentity = c.username
				? { type: UserTokenType.UserName, userName: c.username, password: c.password || '' }
				: { type: UserTokenType.Anonymous };
			this.#session = await client.createSession(userIdentity);
		} catch (err) {
			await client.disconnect().catch(() => {});
			this.#client = null;
			if (err instanceof TwinError) throw err;
			const msg = String(err?.message || err);
			if (/BadIdentityTokenRejected|BadUserAccessDenied|BadIdentityTokenInvalid/.test(msg)) throw new TwinError(TWIN_ERR.AUTH_FAILED, 'The OPC UA server refused the username or password.');
			if (/BadSecurity|BadCertificate|SecurityPolicy|endpoint/i.test(msg)) throw new TwinError(TWIN_ERR.CONNECT_FAILED, `The server does not accept ${c.securityMode || 'None'} security as configured: ${msg}`);
			throw new TwinError(TWIN_ERR.CONNECT_FAILED, `Could not reach the OPC UA server: ${msg}`);
		} finally {
			clearTimeout(timer);
		}
		this._setConnected(true);
	}

	async close() {
		this.#closed = true;
		this._connected = false;
		const sub = this.#subscription;
		this.#subscription = null;
		if (sub) await sub.terminate().catch(() => {});
		const session = this.#session;
		this.#session = null;
		if (session) await session.close().catch(() => {});
		const client = this.#client;
		this.#client = null;
		if (client) await client.disconnect().catch(() => {});
	}

	#needSession() {
		if (!this.#session || !this._connected) throw new TwinError(TWIN_ERR.NOT_CONNECTED, 'The OPC UA session is not open.');
		return this.#session;
	}

	async browse(path, { limit = BROWSE_MAX } = {}) {
		const session = this.#needSession();
		let nodeId;
		try {
			nodeId = resolveNodeId(path || OBJECTS_FOLDER);
		} catch {
			throw new TwinError(TWIN_ERR.BAD_VALUE, `"${path}" is not an OPC UA node id.`);
		}
		const result = await session.browse({
			nodeId,
			browseDirection: BrowseDirection.Forward,
			referenceTypeId: 'HierarchicalReferences',
			includeSubtypes: true,
			nodeClassMask: NodeClass.Variable | NodeClass.Object,
			resultMask: 63,
		});
		const refs = result.references || [];
		const variables = refs.filter((r) => r.nodeClass === NodeClass.Variable).slice(0, limit);
		const infos = variables.length
			? await session.read(
					variables.flatMap((r) => [
						{ nodeId: r.nodeId, attributeId: AttributeIds.DataType },
						{ nodeId: r.nodeId, attributeId: AttributeIds.UserAccessLevel },
					]),
				)
			: [];
		const tags = [];
		for (const r of refs) {
			if (tags.length >= limit) break;
			const id = r.nodeId.toString();
			if (r.nodeClass === NodeClass.Variable) {
				const vi = variables.indexOf(r);
				const dtNode = infos[vi * 2]?.value?.value;
				let dt;
				if (dtNode) dt = await session.getBuiltInDataType(r.nodeId).catch(() => undefined);
				const access = infos[vi * 2 + 1]?.value?.value ?? 0;
				tags.push({ id, name: r.displayName?.text || r.browseName.name, path: path || OBJECTS_FOLDER, dataType: dataTypeName(dt), unit: null, writable: Boolean(access & 2), description: null, container: false });
			} else {
				tags.push({ id, name: r.displayName?.text || r.browseName.name, path: path || OBJECTS_FOLDER, dataType: 'container', unit: null, writable: false, description: null, container: true });
			}
		}
		return { tags, more: refs.length > limit };
	}

	async subscribe(tagIds, { deadband = 0 } = {}) {
		const session = this.#needSession();
		const old = this.#subscription;
		this.#subscription = null;
		if (old) await old.terminate().catch(() => {});

		const subscription = ClientSubscription.create(session, {
			requestedPublishingInterval: this.#cfg.publishingIntervalMs ?? 250,
			requestedLifetimeCount: 60,
			requestedMaxKeepAliveCount: 10,
			maxNotificationsPerPublish: 1000,
			publishingEnabled: true,
			priority: 10,
		});
		this.#subscription = subscription;
		subscription.on('internal_error', (err) => this.emit('error', new TwinError(TWIN_ERR.CONNECT_FAILED, `OPC UA subscription error: ${err.message}`)));

		const filter =
			deadband > 0
				? new DataChangeFilter({ trigger: DataChangeTrigger.StatusValue, deadbandType: DeadbandType.Absolute, deadbandValue: deadband })
				: undefined;

		const items = [];
		for (const id of tagIds) {
			let nodeId;
			try {
				nodeId = resolveNodeId(id);
			} catch {
				throw new TwinError(TWIN_ERR.BAD_VALUE, `"${id}" is not an OPC UA node id.`);
			}
			const item = await ClientMonitoredItem.create(
				subscription,
				{ nodeId, attributeId: AttributeIds.Value },
				{ samplingInterval: this.#cfg.samplingIntervalMs ?? 250, discardOldest: true, queueSize: 10, ...(filter ? { filter } : {}) },
				TimestampsToReturn.Both,
			);
			item.on('changed', (dv) => {
				const good = dv.statusCode?.isGoodish?.() ?? dv.statusCode?.value === 0;
				if (!good) {
					this.emit('sample', { tag: id, value: null, at: Date.now(), sourceAt: dv.sourceTimestamp?.getTime?.() ?? null, bad: true });
					return;
				}
				const v = dv.value?.value;
				if (v === undefined || v === null || typeof v === 'object') return;
				this.emit('sample', { tag: id, value: typeof v === 'bigint' ? Number(v) : v, at: Date.now(), sourceAt: dv.sourceTimestamp?.getTime?.() ?? null });
			});
			items.push(item);
		}
		return async () => {
			if (this.#subscription !== subscription) return;
			this.#subscription = null;
			await subscription.terminate().catch(() => {});
		};
	}

	async read(tagId) {
		const session = this.#needSession();
		const dv = await session.read({ nodeId: resolveNodeId(tagId), attributeId: AttributeIds.Value });
		if (!dv.statusCode.isGoodish()) throw new TwinError(TWIN_ERR.UNKNOWN_TAG, `The server reports ${dv.statusCode.name} for ${tagId}.`);
		const v = dv.value?.value;
		return { tag: tagId, value: typeof v === 'bigint' ? Number(v) : v, at: Date.now(), sourceAt: dv.sourceTimestamp?.getTime?.() ?? null };
	}

	async write(tagId, value) {
		const session = this.#needSession();
		const nodeId = resolveNodeId(tagId);
		const builtIn = this.#dataTypes.get(tagId) ?? (await session.getBuiltInDataType(nodeId));
		this.#dataTypes.set(tagId, builtIn);
		const coerced = coerce(builtIn, value);
		const status = await session.write({ nodeId, attributeId: AttributeIds.Value, value: { value: new Variant({ dataType: builtIn, value: coerced }) } });
		if (!status.isGoodish()) {
			const code = /BadNotWritable|BadUserAccessDenied/.test(status.name) ? TWIN_ERR.NOT_WRITABLE : TWIN_ERR.WRITE_FAILED;
			throw new TwinError(code, `The server refused the write: ${status.name}.`);
		}
		return { tag: tagId, value: coerced, writtenAt: Date.now() };
	}

	/**
	 * Call an OPC UA method.
	 * @param {string} objectId the object that owns the method
	 * @param {string} methodId
	 * @param {Array<{ dataType: string, value: unknown }>} [args]
	 */
	async callMethod(objectId, methodId, args = []) {
		const session = this.#needSession();
		const inputArguments = args.map((a) => {
			const dataType = DataType[a.dataType];
			if (dataType === undefined) throw new TwinError(TWIN_ERR.BAD_VALUE, `Unknown OPC UA data type "${a.dataType}".`);
			return new Variant({ dataType, value: coerce(dataType, a.value) });
		});
		const res = await session.call({ objectId: resolveNodeId(objectId), methodId: resolveNodeId(methodId), inputArguments });
		if (!res.statusCode.isGoodish()) throw new TwinError(TWIN_ERR.WRITE_FAILED, `The method call failed: ${res.statusCode.name}.`);
		return { outputs: (res.outputArguments || []).map((v) => (typeof v.value === 'bigint' ? Number(v.value) : v.value)) };
	}
}

function coerce(dataType, value) {
	const name = DataType[dataType];
	if (name === 'Boolean') {
		if (typeof value === 'boolean') return value;
		if (value === 'true' || value === 1) return true;
		if (value === 'false' || value === 0) return false;
		throw new TwinError(TWIN_ERR.BAD_VALUE, 'This tag takes true or false.');
	}
	if (name === 'String') return String(value);
	if (/Int|Byte|Float|Double/.test(name)) {
		const n = typeof value === 'number' ? value : Number(value);
		if (!Number.isFinite(n)) throw new TwinError(TWIN_ERR.BAD_VALUE, 'This tag takes a number.');
		return /Float|Double/.test(name) ? n : Math.round(n);
	}
	return value;
}
