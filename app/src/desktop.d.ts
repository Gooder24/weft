// The desktop shell's bridge (desktop/preload.js, contextBridge 'desktop'): only in the Electron app, so every use
// asks `window.desktop?.…` first.
type BoardEvent = { type: string; [k: string]: unknown };
/** `counted`: this computer has the hour; `left` seconds of it. */
type YoutubeHour = { counted: boolean; open: boolean; left?: number; broken?: boolean; error?: string };
interface DesktopBridge {
  /** A login window that gives back the cookies or fields `spec` names (main.js collect). */
  collect(spec: Record<string, unknown>): Promise<Record<string, string>>;
  cancelCollect(): Promise<void>;
  /** A Google sign-in in this computer's own browser with a fresh profile (main.js google-signin): Google's and YouTube's
   *  cookies once its window is closed. Absent in older shells and the Tauri shell. */
  googleSignIn?(url: string): Promise<{ name: string; value: string; domain: string; path: string }[]>;
  cancelGoogleSignIn?(): Promise<void>;
  focus(): Promise<void>;
  callNetworks: string[];
  call(spec: { network: string; id: string; beta?: boolean }): Promise<void>;
  forgetCalls(): Promise<void>;
  followNetworks: string[];
  follow(spec: { network: string; who: string }): Promise<void>;
  /** The shell opens links this computer blocks in its own window through asus (main.js openOutside); absent in older shells. */
  linkWindow?: boolean;
  /** YouTube in Feed (desktop/youtube.js): asks, starts or pauses the one hour a day the computer counts; `seen` says a
   *  video is on the screen. `open`: a video may play now. Absent in older shells. */
  youtube?(what: 'status' | 'start' | 'pause' | 'seen'): Promise<YoutubeHour>;
  beeperFind(): Promise<{ files: Record<string, number> } | null>;
  beeperPiece(name: string, offset: number, length: number): Promise<Uint8Array>;
  beeperMedia(ids: string[]): Promise<Record<string, number>>;
  beeperDone(): Promise<void>;
  /** Puts a file of a message on the system clipboard as a file (main.js copy-file); absent in older shells. */
  copyFile?(file: { name: string; bytes: Uint8Array }): Promise<void>;
  board: {
    call(op: string, ...args: unknown[]): Promise<unknown>;
    send(what: { files?: Iterable<File>; text?: string; to?: unknown }): Promise<unknown>;
    on(fn: (ev: BoardEvent) => void): () => void;
  };
}
interface Window {
  desktop?: DesktopBridge;
}
