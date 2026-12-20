'use strict';
// A fake switcher for the automated tests. Behaves like the Atem class from atem-connection
// in what the bridge uses: connect/destroy, state, downloading and writing macros.

const { EventEmitter } = require('events');

function makeWorld(overrides = {}) {
  return {
    respond: true, // does the switcher answer at all
    capacity: 5, // how many simultaneous connections it lets in
    holdMs: 0, // how long it holds a place after a disconnect (a ghost)
    sessions: 0,
    connectDelayMs: 5,
    corruptUploads: false, // garble the written bytes
    ignoreProps: false, // ignore the name/description
    apiVersion: 131104,
    productIdentifier: 'ATEM 2 M/E Constellation HD',
    macroCount: 100,
    macros: new Map(), // index -> {name, description, data}
    running: null, // index of the running macro
    instances: [],
    ...overrides,
  };
}

function createFakeAtemClass(world) {
  return class FakeAtem extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this._session = false;
      this.destroyed = false;
      world.instances.push(this);
    }

    get state() {
      if (!this._session) return undefined;
      const macroProperties = [];
      for (let i = 0; i < world.macroCount; i++) {
        const m = world.macros.get(i);
        macroProperties.push(m
          ? { isUsed: true, hasUnsupportedOps: false, name: m.name, description: m.description }
          : { isUsed: false, hasUnsupportedOps: false, name: '', description: '' });
      }
      return {
        info: {
          apiVersion: world.apiVersion,
          productIdentifier: world.productIdentifier,
          model: 19,
          macroPool: { macroCount: world.macroCount },
          mixEffects: [{}, {}],
          superSources: [{}],
        },
        macro: {
          macroProperties,
          macroPlayer: { isRunning: world.running !== null, isWaiting: false, loop: false, macroIndex: world.running ?? 0 },
          macroRecorder: { isRecording: false, macroIndex: 0 },
        },
      };
    }

    async connect() {
      if (!world.respond || world.sessions >= world.capacity) return; // silent
      setTimeout(() => {
        if (this.destroyed) return;
        world.sessions += 1;
        this._session = true;
        this.emit('connected');
      }, world.connectDelayMs);
    }

    async destroy() {
      this.destroyed = true;
      this._release();
    }

    async disconnect() {
      this._release();
    }

    _release() {
      if (!this._session) return;
      this._session = false;
      if (world.holdMs > 0) setTimeout(() => { world.sessions -= 1; }, world.holdMs);
      else world.sessions -= 1;
    }

    /** Simulates a pulled cable. */
    simulateLoss() {
      this.emit('disconnected');
    }

    _changed(index) {
      this.emit('stateChanged', this.state, [`macro.macroProperties.${index}`]);
    }

    async downloadMacro(index) {
      const m = world.macros.get(index);
      if (!m) throw new Error('slot empty');
      return Buffer.from(m.data);
    }

    async uploadMacro(index, name, data) {
      if (world.failUploads && world.failUploads.has(index)) throw new Error('the switcher refused the write (simulated)');
      const copy = Buffer.from(data);
      if (world.corruptUploads && copy.length) copy[0] ^= 0xff;
      world.macros.set(index, { name, description: '', data: copy });
      this._changed(index);
    }

    async macroUpdateProperties(props, index) {
      const m = world.macros.get(index);
      if (!m || world.ignoreProps) return;
      if (props.name !== undefined) m.name = props.name;
      if (props.description !== undefined) m.description = props.description;
      this._changed(index);
    }

    async macroDelete(index) {
      world.macros.delete(index);
      this._changed(index);
    }
  };
}

module.exports = { makeWorld, createFakeAtemClass };
