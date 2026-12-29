// The few browser features stage.js uses, so its tests need no browser.

export class FakeElement {
	constructor(tag) {
		this.tag = tag;
		this.dataset = {};
		this.attributes = {};
		this.children = [];
		this.listeners = {};
		this.hidden = false;
		this.textContent = '';
	}

	setAttribute(name, value) { this.attributes[name] = String(value); }

	getAttribute(name) { return this.attributes[name] ?? null; }

	append(...nodes) { this.children.push(...nodes); }

	appendChild(node) { this.children.push(node); }

	set innerHTML(value) {
		if (value !== '') throw new Error('innerHTML must only be used to clear');
		this.children = [];
	}

	addEventListener(name, listener) { this.listeners[name] = listener; }

	click() { this.listeners.click(); }

	remove() { this.removed = true; }

	find(test) {
		if (test(this)) return this;
		for (const child of this.children) {
			const found = child.find(test);
			if (found) return found;
		}
		return null;
	}
}

export function fakeDocument() {
	return {
		head: new FakeElement('head'),
		body: new FakeElement('body'),
		createElement: (tag) => new FakeElement(tag),
		getElementById: () => null,
		querySelector: () => null,
	};
}
