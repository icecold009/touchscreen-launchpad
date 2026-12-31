import assert from "node:assert/strict";
import test from "node:test";

import {
  bindSampleEditorControls,
  createPlaybackPlan,
  createReversedBuffer,
  createWaveformPeaks,
  getBufferPeak,
  normalizeSampleProcessing,
  normalizeSampleRegion,
} from "../src/sample-editor.js";

test("sample regions stay ordered and playback plans map reverse bounds", () => {
  const region = normalizeSampleRegion({ start: 0.8, end: 0.2, loopStart: 0.9, loopEnd: 0.1, reverse: true });
  assert.deepEqual(region, { start: 0.8, end: 0.8, loopStart: 0.8, loopEnd: 0.8, reverse: true });
  const plan = createPlaybackPlan({ duration: 4, region: { start: 0.25, end: 0.75, reverse: true }, timeStretch: 2, pitchCents: -120 });
  assert.equal(plan.offset, 1);
  assert.equal(plan.duration, 2);
  assert.equal(plan.playbackRate, 2);
  assert.equal(plan.detune, -120);
  assert.equal(plan.reverse, true);
});

test("waveform peaks and reverse-buffer helper are deterministic", () => {
  const samples = Float32Array.from([0, 0.5, -1, 0.25]);
  const buffer = { getChannelData: () => samples, numberOfChannels: 1, length: samples.length, sampleRate: 4, duration: 1 };
  assert.deepEqual(createWaveformPeaks(buffer, 4), [0, 0.5, 1, 0.25, 0, 0, 0, 0]);
  const context = {
    createBuffer: (channels, length, sampleRate) => {
      const data = Float32Array.from({ length });
      return { numberOfChannels: channels, length, sampleRate, data, getChannelData: () => data };
    },
  };
  const reversed = createReversedBuffer(context, buffer);
  assert.deepEqual([...reversed.getChannelData()], [0.25, -1, 0.5, 0]);
  assert.equal(getBufferPeak(buffer, { start: 0.25, end: 0.75 }), 1);
  assert.deepEqual(normalizeSampleProcessing({ zoom: 20, fadeIn: -1, fadeOut: 2, normalize: true }), {
    zoom: 8,
    fadeIn: 0,
    fadeOut: 1,
    normalize: true,
  });
});


test("sample editor bindings preserve event mapping, order, and single callbacks", () => {
  const registrations = [];
  const calls = [];
  class Control extends EventTarget {
    constructor(name) {
      super();
      this.name = name;
    }
    addEventListener(type, callback, options) {
      registrations.push([this.name, type]);
      super.addEventListener(type, callback, options);
    }
  }
  const file = new Control("file");
  const previewNames = [
    "start", "end", "loopStart", "loopEnd", "reverse", "zoom", "fadeIn", "fadeOut",
    "normalize", "pitch", "stretch", "pan", "filterType", "filterFrequency",
    "delaySend", "reverbSend", "attack", "release",
  ];
  const previews = previewNames.map((name) => new Control(name));
  const regions = previews.slice(0, 5);
  const count = new Control("count");
  const create = new Control("create");
  const clear = new Control("clear");
  const record = (name) => (event) => calls.push([name, event.target.name, event.type, event.bubbles]);
  bindSampleEditorControls({
    sampleFileInput: file,
    previewInputs: previews,
    regionInputs: regions,
    sliceCountInput: count,
    createSlicesButton: create,
    clearSlicesButton: clear,
    onFileChange: record("file"),
    onPreviewInput: record("preview"),
    onRegionChange: record("region"),
    onSliceCountInput: record("count"),
    onCreateSlices: record("create"),
    onClearSlices: record("clear"),
  });
  assert.deepEqual(registrations, [
    ["file", "change"],
    ...previewNames.map((name) => [name, "input"]),
    ...previewNames.slice(0, 5).map((name) => [name, "change"]),
    ["count", "input"], ["create", "click"], ["clear", "click"],
  ]);
  for (const control of [file, ...previews, count, create, clear]) {
    for (const type of ["input", "change", "click"]) {
      control.dispatchEvent(new Event(type, { bubbles: true }));
    }
  }
  assert.deepEqual(calls, [
    ["file", "file", "change", true],
    ...previewNames.flatMap((name, index) => [
      ["preview", name, "input", true],
      ...(index < 5 ? [["region", name, "change", true]] : []),
    ]),
    ["count", "count", "input", true],
    ["create", "create", "click", true],
    ["clear", "clear", "click", true],
  ]);
});
