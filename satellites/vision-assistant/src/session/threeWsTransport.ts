import { LevelMeter } from './levels';
import { MicrophoneTap, StillTaker, VoicePlayer } from './media';
import { SpeechDetector } from './speechDetector';
import { RelayError, ThreeWsApi, speakable, type ChatTurn, type FetchLike } from './threeWsApi';
import {
  TransportError,
  type ConnectOptions,
  type MicrophoneOutcome,
  type SessionTransport,
  type TransportEvent,
  type VisionTrack,
} from './transport';
import { SPEECH_RATE, concat, downsample, encodeWav } from './wav';

/** The microphone as the transport uses it. */
export interface Microphone {
  readonly level: number;
  close(): void;
}

/** A still of the shared picture, as a JPEG data URL. */
export interface Stills {
  take(): Promise<string | null>;
  close(): void;
}

/** The character's voice as the transport plays it. */
export interface Player {
  /** True from the start of a voice until it plays out or is stopped. */
  readonly playing: boolean;
  play(audio: ArrayBuffer, onStart: () => void): Promise<void>;
  stop(): void;
  setVolume(volume: number): void;
  level(): number;
  close(): void;
}

/** The browser media behind the transport, so tests can stand in for it. */
export interface Media {
  /** The sample rate of the microphone's chunks. */
  sampleRate(): number;
  openMicrophone(
    deviceId: string | null,
    onChunk: (samples: Float32Array) => void,
  ): Promise<Microphone>;
  stills(track: MediaStreamTrack): Stills;
  player(volume: number): Player;
  permission(): Promise<'granted' | 'denied' | 'prompt'>;
}

/** The real browser media: one audio context for the microphone and the voice. */
export function browserMedia(): Media {
  let context: AudioContext | null = null;
  const audio = () => (context ??= new AudioContext());
  return {
    sampleRate: () => audio().sampleRate,
    openMicrophone: (deviceId, onChunk) => MicrophoneTap.open(audio(), deviceId, onChunk),
    stills: (track) => new StillTaker(track),
    player: (volume) => new VoicePlayer(audio(), volume),
    async permission() {
      try {
        const status = await navigator.permissions.query({ name: 'microphone' });
        return status.state;
      } catch {
        // Firefox before 125 and some embedded views cannot be asked without asking the person.
        return 'prompt';
      }
    },
  };
}

/** Why `connect()` failed: an unreachable network, or the service saying no. */
export function connectFailure(error: unknown, online: boolean): TransportError {
  if (error instanceof TransportError) return error;
  if (!online || error instanceof TypeError) {
    return new TransportError('network', 'The network could not reach three.ws.');
  }
  return new TransportError('service', 'three.ws did not start the session.');
}

/** What a failed `getUserMedia` means for the person. */
export function microphoneFailure(error: unknown): MicrophoneOutcome {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'none';
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy';
  return 'blocked';
}

/** The words that tell the character what it sees, joined to the question it is asked. */
export function groundedMessage(
  question: string,
  kind: VisionTrack['kind'] | null,
  seen: string | null,
): string {
  if (kind === null) return question;
  const where = kind === 'camera' ? "the person's camera" : 'the screen the person is sharing';
  const sight =
    seen === null || seen === ''
      ? `You are looking at ${where}, but the picture could not be read this time; say so if the question needs it.`
      : `You are looking at ${where}. What it shows right now: ${seen}`;
  return `${question}\n\n[${sight} Answer as someone who can see it, without mentioning this note.]`.slice(
    0,
    4000,
  );
}

/** The prompt that reads a still for one question. */
export function stillPrompt(question: string): string {
  return `Describe what this picture shows that helps answer the question "${question.slice(0, 500)}". Be concrete: name objects, read any visible text exactly, and note positions and colors when they matter. Do not answer the question itself.`;
}

/** Audio before speech is detected, kept so the first syllable is not cut. */
const prerollMs = 400;
/** Shorter than this is a click or a cough, never sent. */
const shortestSpeechMs = 300;
/** Turns kept for the character's context: ten exchanges. */
const historyTurns = 20;

interface Turn {
  controller: AbortController;
  /** Typed: the session sent it; spoken: the microphone heard it. */
  typed: boolean;
}

/**
 * The conversation with a three.ws agent, turn by turn: the microphone's speech is transcribed, the
 * shared picture is read for each question, the agent answers through `/api/chat`, and the answer
 * is spoken through `/api/speak`. Every call goes through the app server's relay.
 */
export class ThreeWsTransport implements SessionTransport {
  readonly characterLevel: LevelMeter;
  readonly userLevel: LevelMeter;

  private readonly media: Media;
  private readonly fetchFn: FetchLike;
  private readonly online: () => boolean;
  private readonly listeners = new Set<(event: TransportEvent) => void>();

  private api: ThreeWsApi | null = null;
  private characterId = '';
  private history: ChatTurn[] = [];
  private replies = 0;
  private turn: Turn | null = null;

  private microphone: Microphone | null = null;
  private microphoneWork: Promise<unknown> = Promise.resolve();
  private device: string | null = null;
  private readonly detector = new SpeechDetector();
  private preroll: Float32Array[] = [];
  private prerollSamples = 0;
  private speech: Float32Array[] = [];

  private vision: VisionTrack | null = null;
  private stills: Stills | null = null;

  private player: Player | null = null;
  private volume = 1;

  constructor(
    media: Media = browserMedia(),
    fetchFn: FetchLike = (input, init) => fetch(input, init),
    online: () => boolean = () => navigator.onLine,
  ) {
    this.media = media;
    this.fetchFn = fetchFn;
    this.online = online;
    this.characterLevel = new LevelMeter(() => this.player?.level() ?? 0);
    this.userLevel = new LevelMeter(() => this.microphone?.level ?? 0);
  }

  connect(options: ConnectOptions): Promise<void> {
    try {
      this.endTurn();
      if (options.token === '')
        throw new TransportError('service', 'The app server gave no session.');
      if (!this.online())
        throw new TransportError('network', 'The network could not reach three.ws.');
      if (options.characterId !== this.characterId) this.history = [];
      this.characterId = options.characterId;
      this.api = new ThreeWsApi(options.token, this.fetchFn);
      this.player ??= this.media.player(this.volume);
      this.emit({ type: 'activity', activity: 'idle' });
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(connectFailure(error, this.online()));
    }
  }

  async disconnect(): Promise<void> {
    this.endTurn();
    this.api = null;
    await this.setMicrophone(false);
    this.player?.close();
    this.player = null;
  }

  sendText(text: string): boolean {
    const question = text.trim();
    if (!this.api || question === '') return false;
    this.emit({ type: 'question', text: question });
    this.emit({ type: 'question-taken', text: question });
    void this.answer(question, this.startTurn(true));
    return true;
  }

  interrupt(): void {
    if (!this.turn && !this.player?.playing) return;
    this.endTurn();
    this.emit({ type: 'activity', activity: 'idle' });
  }

  setMicrophone(open: boolean): Promise<MicrophoneOutcome> {
    const work = this.microphoneWork.then(() =>
      open ? this.openMicrophone() : this.closeMicrophone(),
    );
    this.microphoneWork = work.catch(() => undefined);
    return work;
  }

  async setMicrophoneDevice(deviceId: string | null): Promise<void> {
    if (deviceId === this.device) return;
    this.device = deviceId;
    if (!this.microphone) return;
    // An open microphone moves at once; the speech in progress goes with the old one.
    await this.setMicrophone(false);
    await this.setMicrophone(true);
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, volume));
    this.player?.setVolume(this.volume);
  }

  microphonePermission(): Promise<'granted' | 'denied' | 'prompt'> {
    return this.media.permission();
  }

  setVision(vision: VisionTrack | null): Promise<void> {
    if (vision?.track === this.vision?.track && vision?.kind === this.vision?.kind) {
      return Promise.resolve();
    }
    this.stills?.close();
    this.stills = vision ? this.media.stills(vision.track) : null;
    this.vision = vision;
    return Promise.resolve();
  }

  subscribe(listener: (event: TransportEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // The microphone -----------------------------------------------------------------------------

  private async openMicrophone(): Promise<MicrophoneOutcome> {
    if (this.microphone) return 'on';
    try {
      this.microphone = await this.media.openMicrophone(this.device, (samples) => {
        this.hear(samples);
      });
      return 'on';
    } catch (error) {
      return microphoneFailure(error);
    }
  }

  private closeMicrophone(): MicrophoneOutcome {
    const microphone = this.microphone;
    if (!microphone) return 'on';
    this.microphone = null;
    microphone.close();
    // Letting go of the talk button ends the question there.
    if (this.detector.inSpeech) this.endSpeech(this.detector.speechMs);
    this.detector.reset();
    this.preroll = [];
    this.prerollSamples = 0;
    return 'on';
  }

  private hear(samples: Float32Array): void {
    const rate = this.media.sampleRate();
    const durationMs = (samples.length / rate) * 1000;
    const level = this.microphone?.level ?? 0;
    const wasSpeaking = this.detector.inSpeech;
    const event = this.detector.feed(level, durationMs);

    if (event === 'start') {
      this.speech = [...this.preroll, samples];
      this.preroll = [];
      this.prerollSamples = 0;
      // Talking over the character stops it, as a person would expect.
      if (this.turn || this.player?.playing) this.endTurn();
      this.emit({ type: 'activity', activity: 'listening' });
      return;
    }
    if (event === 'end') {
      this.speech.push(samples);
      this.endSpeech(Number.POSITIVE_INFINITY);
      return;
    }
    if (wasSpeaking) {
      this.speech.push(samples);
      return;
    }
    this.preroll.push(samples);
    this.prerollSamples += samples.length;
    const keep = (prerollMs / 1000) * rate;
    while (this.prerollSamples - (this.preroll[0]?.length ?? 0) >= keep) {
      this.prerollSamples -= this.preroll.shift()?.length ?? 0;
    }
  }

  /** Sends the speech heard so far to be transcribed, when there was enough of it. */
  private endSpeech(spokenMs: number): void {
    const chunks = this.speech;
    this.speech = [];
    if (!this.api || spokenMs < shortestSpeechMs || chunks.length === 0) {
      this.emit({ type: 'activity', activity: 'idle' });
      return;
    }
    const samples = downsample(concat(chunks), this.media.sampleRate(), SPEECH_RATE);
    void this.transcribe(encodeWav(samples, SPEECH_RATE), this.startTurn(false));
  }

  private async transcribe(wav: Uint8Array, turn: Turn): Promise<void> {
    const api = this.api;
    if (!api) return;
    this.emit({ type: 'activity', activity: 'thinking' });
    let question: string;
    try {
      question = await api.transcribe(wav, turn.controller.signal);
    } catch (error) {
      this.failTurn(turn, error, null);
      return;
    }
    if (this.turn !== turn) return;
    if (question === '') {
      this.turn = null;
      this.emit({ type: 'activity', activity: 'idle' });
      return;
    }
    this.emit({ type: 'question', text: question });
    await this.answer(question, turn);
  }

  // A turn ---------------------------------------------------------------------------------------

  private startTurn(typed: boolean): Turn {
    this.endTurn();
    const turn = { controller: new AbortController(), typed };
    this.turn = turn;
    return turn;
  }

  private endTurn(): void {
    this.turn?.controller.abort();
    this.turn = null;
    this.player?.stop();
  }

  private async answer(question: string, turn: Turn): Promise<void> {
    const api = this.api;
    if (!api || this.turn !== turn) return;
    const { signal } = turn.controller;
    this.emit({ type: 'activity', activity: 'thinking' });
    const id = `three-ws-reply-${String(++this.replies)}`;
    // Set from the stream's callback, so a record: flow analysis would pin a plain `let` to false.
    const shown = { text: false };
    try {
      const message = groundedMessage(
        question,
        this.vision?.kind ?? null,
        await this.look(question, api, signal),
      );
      if (this.turn !== turn) return;
      const reply = await api.ask(
        message,
        this.history,
        this.characterId,
        ({ text, done }) => {
          if (this.turn !== turn || (!done && text === '')) return;
          shown.text = true;
          this.emit({ type: 'reply', id, text, streaming: !done });
        },
        signal,
      );
      if (this.turn !== turn) return;
      if (reply.text === '') {
        this.turn = null;
        this.emit({ type: 'no-reply' });
        this.emit({ type: 'activity', activity: 'idle' });
        return;
      }
      this.history = [
        ...this.history,
        { role: 'user' as const, content: message },
        { role: 'assistant' as const, content: reply.text.slice(0, 4000) },
      ].slice(-historyTurns);
      if (!reply.voiced) {
        // A note about actions this app cannot show is read, not spoken in the agent's voice.
        this.turn = null;
        this.emit({ type: 'activity', activity: 'idle' });
        return;
      }
      await this.say(reply.text, turn, question);
    } catch (error) {
      if (shown.text && !(error instanceof RelayError && error.expired)) {
        // The words already shown stay; only the voice is lost.
        if (this.turn === turn) {
          this.turn = null;
          this.emit({ type: 'activity', activity: 'idle' });
        }
        return;
      }
      this.failTurn(turn, error, question);
    }
  }

  /** What the shared picture shows for this question; null when nothing is shared or it failed. */
  private async look(
    question: string,
    api: ThreeWsApi,
    signal: AbortSignal,
  ): Promise<string | null> {
    const stills = this.stills;
    if (!stills) return null;
    try {
      const image = await stills.take();
      if (image === null) return null;
      return await api.describe(image, stillPrompt(question), signal);
    } catch (error) {
      if (signal.aborted || (error instanceof RelayError && error.expired)) throw error;
      return null;
    }
  }

  private async say(reply: string, turn: Turn, question: string): Promise<void> {
    const api = this.api;
    const player = this.player;
    const words = speakable(reply);
    if (!api || !player || words === '') {
      this.finish(turn);
      return;
    }
    try {
      const audio = await api.speak(words, turn.controller.signal);
      if (this.turn !== turn) return;
      await player.play(audio, () => {
        if (this.turn === turn) this.emit({ type: 'activity', activity: 'speaking' });
      });
    } catch (error) {
      if (error instanceof RelayError && error.expired) {
        this.failTurn(turn, error, question);
        return;
      }
      // A voice that could not be made leaves the written reply; the turn still ends.
    }
    this.finish(turn);
  }

  private finish(turn: Turn): void {
    if (this.turn !== turn) return;
    this.turn = null;
    this.emit({ type: 'activity', activity: 'idle' });
  }

  /** Ends a turn that failed; `question` is null when the speech was never made out. */
  private failTurn(turn: Turn, error: unknown, question: string | null): void {
    if (this.turn !== turn || turn.controller.signal.aborted) return;
    this.turn = null;
    if (question !== null) this.emit({ type: 'question-failed', text: question });
    this.emit({ type: 'activity', activity: 'idle' });
    // An expired session token: the session connects again with a fresh one.
    if (error instanceof RelayError && error.expired) {
      this.api = null;
      this.emit({ type: 'ended' });
    }
  }

  private emit(event: TransportEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }
}
