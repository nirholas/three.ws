import { rms } from './wav';

/**
 * The browser media the transport works with: the microphone as a stream of samples, the shared
 * picture as stills, and the character's voice as played audio with its loudness.
 */

/** Passes the microphone's samples to the page in chunks of about 40 ms. */
const TAP_SOURCE = `
class ThreeWsTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = Math.max(256, Math.round(sampleRate * 0.04));
    this.buffer = new Float32Array(this.size);
    this.filled = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      let read = 0;
      while (read < channel.length) {
        const take = Math.min(channel.length - read, this.size - this.filled);
        this.buffer.set(channel.subarray(read, read + take), this.filled);
        this.filled += take;
        read += take;
        if (this.filled === this.size) {
          this.port.postMessage(this.buffer);
          this.buffer = new Float32Array(this.size);
          this.filled = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('three-ws-tap', ThreeWsTap);
`;

const tapModules = new WeakMap<BaseAudioContext, Promise<void>>();

function loadTap(context: AudioContext): Promise<void> {
  let loading = tapModules.get(context);
  if (!loading) {
    const url = URL.createObjectURL(new Blob([TAP_SOURCE], { type: 'text/javascript' }));
    loading = context.audioWorklet.addModule(url).finally(() => {
      URL.revokeObjectURL(url);
    });
    tapModules.set(context, loading);
  }
  return loading;
}

/** A context made before the page had a click or a key starts suspended; this wakes it. */
export function wake(context: AudioContext): void {
  if (context.state !== 'suspended') return;
  const resume = () => void context.resume();
  resume();
  window.addEventListener('pointerdown', resume, { once: true });
  window.addEventListener('keydown', resume, { once: true });
}

/** An open microphone: its samples go to `onChunk`, at the context's rate. */
export class MicrophoneTap {
  readonly stream: MediaStream;
  private readonly source: MediaStreamAudioSourceNode;
  private readonly node: AudioWorkletNode;
  private readonly sink: GainNode;
  /** The loudness of the newest chunk, 0 to 1. */
  level = 0;

  private constructor(
    stream: MediaStream,
    source: MediaStreamAudioSourceNode,
    node: AudioWorkletNode,
    sink: GainNode,
  ) {
    this.stream = stream;
    this.source = source;
    this.node = node;
    this.sink = sink;
  }

  /** Opens the microphone; rejects as `getUserMedia` does. */
  static async open(
    context: AudioContext,
    deviceId: string | null,
    onChunk: (samples: Float32Array) => void,
  ): Promise<MicrophoneTap> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    try {
      await loadTap(context);
      wake(context);
      const source = context.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(context, 'three-ws-tap', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        channelCountMode: 'explicit',
      });
      // A node with nothing pulling it may not run: a silent gain to the speakers keeps it going.
      const sink = context.createGain();
      sink.gain.value = 0;
      source.connect(node);
      node.connect(sink);
      sink.connect(context.destination);
      const tap = new MicrophoneTap(stream, source, node, sink);
      node.port.onmessage = (message: MessageEvent<Float32Array>) => {
        tap.level = rms(message.data);
        onChunk(message.data);
      };
      return tap;
    } catch (error) {
      for (const track of stream.getTracks()) track.stop();
      throw error;
    }
  }

  close(): void {
    this.node.port.onmessage = null;
    this.source.disconnect();
    this.node.disconnect();
    this.sink.disconnect();
    for (const track of this.stream.getTracks()) track.stop();
    this.level = 0;
  }
}

/** The longest side of a still sent to be read; more costs time and says little more. */
const STILL_SIDE = 1024;

/** Takes stills of a shared picture. The track is never stopped here: its owner does that. */
export class StillTaker {
  private readonly video: HTMLVideoElement;
  private readonly canvas = document.createElement('canvas');
  private readonly playing: Promise<void>;

  constructor(track: MediaStreamTrack) {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.srcObject = new MediaStream([track]);
    this.playing = this.video.play().catch(() => undefined);
  }

  /** A JPEG data URL of what the track shows now, or null when it shows nothing yet. */
  async take(): Promise<string | null> {
    await this.playing;
    if (this.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      await new Promise<void>((done) => {
        const ready = () => {
          done();
        };
        this.video.addEventListener('loadeddata', ready, { once: true });
        setTimeout(ready, 1500);
      });
    }
    const width = this.video.videoWidth;
    const height = this.video.videoHeight;
    if (width === 0 || height === 0) return null;
    const scale = Math.min(1, STILL_SIDE / Math.max(width, height));
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(height * scale);
    const context = this.canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
    return this.canvas.toDataURL('image/jpeg', 0.82);
  }

  close(): void {
    this.video.pause();
    this.video.srcObject = null;
  }
}

/** Plays the character's voice through a gain for the volume and an analyser for its loudness. */
export class VoicePlayer {
  private readonly context: AudioContext;
  private readonly gain: GainNode;
  private readonly analyser: AnalyserNode;
  private readonly buffer: Float32Array<ArrayBuffer>;
  private source: AudioBufferSourceNode | null = null;

  constructor(context: AudioContext, volume: number) {
    this.context = context;
    this.gain = context.createGain();
    this.gain.gain.value = volume;
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = 512;
    this.buffer = new Float32Array(this.analyser.fftSize);
    this.gain.connect(this.analyser);
    this.analyser.connect(context.destination);
  }

  setVolume(volume: number): void {
    this.gain.gain.value = volume;
  }

  /** Decodes and plays `audio`; resolves when it has played out or was stopped. */
  async play(audio: ArrayBuffer, onStart: () => void): Promise<void> {
    this.stop();
    wake(this.context);
    const decoded = await this.context.decodeAudioData(audio);
    const source = this.context.createBufferSource();
    source.buffer = decoded;
    source.connect(this.gain);
    this.source = source;
    await new Promise<void>((done) => {
      source.onended = () => {
        done();
      };
      source.start();
      onStart();
    });
    if (this.source === source) this.source = null;
    source.disconnect();
  }

  get playing(): boolean {
    return this.source !== null;
  }

  stop(): void {
    const source = this.source;
    this.source = null;
    if (!source) return;
    try {
      source.stop();
    } catch {
      // A source that never started has nothing to stop.
    }
  }

  /** The voice's loudness now, 0 to 1. */
  level(): number {
    if (!this.source) return 0;
    this.analyser.getFloatTimeDomainData(this.buffer);
    return rms(this.buffer);
  }

  close(): void {
    this.stop();
    this.gain.disconnect();
    this.analyser.disconnect();
  }
}
