// A real OPC UA server (node-opcua's own) for tests. A running timer in this
// process moves the values, so subscriptions see genuine data-change
// notifications rather than a canned reply.

import { DataType, OPCUAServer, StatusCodes, Variant } from 'node-opcua';

import { freePort } from './mosquitto.js';

/**
 * @returns {Promise<{ endpointUrl: string, port: number, ns: number, setTemperature: (n: number) => void, writes: Array, calls: Array, stop: () => Promise<void> }>}
 */
export async function startOpcUaServer({ users, port: fixedPort } = {}) {
	const port = fixedPort ?? (await freePort());
	const server = new OPCUAServer({
		port,
		resourcePath: '/UA/twin',
		buildInfo: { productName: 'twin-test-server', buildNumber: '1' },
		allowAnonymous: !users,
		...(users
			? {
					userManager: {
						isValidUser: (u, p) => users[u] === p,
					},
				}
			: {}),
	});
	await server.initialize();
	const space = server.engine.addressSpace;
	const ns = space.getOwnNamespace();
	const plant = ns.addObject({ organizedBy: space.rootFolder.objects, browseName: 'Plant' });

	let temperature = 20;
	let level = 50;
	let pump = false;
	let setpoint = 70;
	const writes = [];
	const calls = [];

	ns.addVariable({
		componentOf: plant,
		browseName: 'Temperature',
		nodeId: 's=Plant.Temperature',
		dataType: 'Double',
		accessLevel: 'CurrentRead',
		userAccessLevel: 'CurrentRead',
		value: { get: () => new Variant({ dataType: DataType.Double, value: temperature }) },
	});
	ns.addVariable({
		componentOf: plant,
		browseName: 'Level',
		nodeId: 's=Plant.Level',
		dataType: 'Double',
		accessLevel: 'CurrentRead',
		userAccessLevel: 'CurrentRead',
		value: { get: () => new Variant({ dataType: DataType.Double, value: level }) },
	});
	ns.addVariable({
		componentOf: plant,
		browseName: 'PumpRunning',
		nodeId: 's=Plant.PumpRunning',
		dataType: 'Boolean',
		value: { get: () => new Variant({ dataType: DataType.Boolean, value: pump }) },
	});
	ns.addVariable({
		componentOf: plant,
		browseName: 'Setpoint',
		nodeId: 's=Plant.Setpoint',
		dataType: 'Double',
		minimumSamplingInterval: 100,
		accessLevel: 'CurrentRead | CurrentWrite',
		userAccessLevel: 'CurrentRead | CurrentWrite',
		value: {
			get: () => new Variant({ dataType: DataType.Double, value: setpoint }),
			set: (variant) => {
				setpoint = variant.value;
				writes.push({ tag: 's=Plant.Setpoint', value: setpoint });
				return StatusCodes.Good;
			},
		},
	});
	const method = ns.addMethod(plant, {
		browseName: 'ResetCounters',
		nodeId: 's=Plant.ResetCounters',
		inputArguments: [{ name: 'channel', dataType: DataType.UInt32 }],
		outputArguments: [{ name: 'cleared', dataType: DataType.UInt32 }],
	});
	method.bindMethod((inputArguments, _ctx, callback) => {
		calls.push(inputArguments[0].value);
		callback(null, { statusCode: StatusCodes.Good, outputArguments: [{ dataType: DataType.UInt32, value: inputArguments[0].value * 2 }] });
	});

	const timer = setInterval(() => {
		temperature = Math.round((temperature + 0.7) * 100) / 100;
		level = 50 + Math.sin(Date.now() / 1500) * 30;
		pump = Math.floor(Date.now() / 3000) % 2 === 0;
	}, 100);
	timer.unref();

	await server.start();
	const endpointUrl = `opc.tcp://127.0.0.1:${port}/UA/twin`;
	return {
		endpointUrl,
		port,
		ns: ns.index,
		setTemperature: (n) => {
			temperature = n;
		},
		writes,
		calls,
		stop: async () => {
			clearInterval(timer);
			await server.shutdown(0);
		},
	};
}
