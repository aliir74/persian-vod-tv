// Shapes shared by the unbuilt JavaScript. Types only; nothing here ships.

interface TizenApi {
  tvinputdevice: { registerKey(name: string): void };
  application: { getCurrentApplication(): { exit(): void } };
}
// Exists only on the TV, and there only on the app's own page.
declare var tizen: TizenApi;

interface Window {
  tizen?: Partial<TizenApi>;
  // Set by each app's index.html for apps/launcher.js.
  APP: { title: string; gateway: string; path: string };
  __tvfix?: Tvfix.Installed;
  __tvBridge?: boolean;
  // The Navigation API; TVs before Chromium 102 lack it.
  navigation?: { currentEntry: { index: number } | null; entries?(): { url: string | null }[] };
}

interface XMLHttpRequest {
  __tvfixReq?: Tvfix.Request;
}

declare namespace Tvfix {
  type Win = Window & typeof globalThis;
  type Site = 'filimo' | 'sheyda' | 'namava';
  type Dir = 'left' | 'up' | 'right' | 'down';
  type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

  interface State {
    site: string;
    pathname: string;
    search: string;
    overlayOpen: boolean;
    hasVideo: boolean;
    paused: boolean;
    fixFocus: boolean;
    noFallback?: boolean;
    scrub?: boolean;
    seekable?: boolean;
    scrubbing?: boolean;
    controlsShown?: boolean;
  }

  type Seek = { do: 'seek'; delta: number };
  type Media = { do: 'play' | 'pause' | 'stop' } | Seek;
  type Action =
    | Media
    | { do: 'scrub'; delta: number }
    | { do: 'move' | 'defer'; dir: Dir }
    | { do: 'end-scrub' | 'close-overlay' | 'exit' | 'back' | 'swallow' | 'release' | 'click' };

  type ExitStep = { how: 'tizen' | 'close' } | { how: 'history'; delta: number };

  type Player = Pick<HTMLVideoElement, 'currentTime' | 'duration' | 'play' | 'pause'>;
  type Classes = { classList: { add(...names: string[]): void; remove(...names: string[]): void } };
  type NavResult = 'moved' | 'edge' | 'out' | null;

  interface Adapter {
    overlay: string[];
    closeOverlay(el: HTMLElement | null, win: Win): void;
    closeText?: string;
    siteFocus?: string | null;
    // The site's own play control, clicked instead of the <video> when it is on screen.
    playButton?: string | null;
    fallback?: boolean;
    dialogPlayer?: boolean;
    scrub?: boolean;
    progress?: boolean;
    fixInputs?(doc: Document): void;
    keyboardKeys?: string;
    keyboardNav?: KeyboardNav;
    episodes?: Episodes;
    css?: string;
    focusable: string;
  }
  // Generic, because it only needs elements that have a box and classes.
  type KeyboardNav = <K extends Classes & { getBoundingClientRect(): Box }, R extends Classes>(
    doc: { querySelector(selector: string): unknown },
    dir: Dir,
    keys: K[],
    rowOf: (key: K) => R | null
  ) => NavResult;
  interface Episodes {
    page: RegExp;
    tiles: string;
    episode: RegExp;
    title: string;
  }

  // The fields of Filimo's watch reply that tvfix reads. Every one can be missing.
  interface WatchReply {
    uid?: string;
    serial?: { enable?: boolean };
    next_part?: { enable?: boolean; uid?: string };
    watch_action: {
      visit_url?: { formAction?: string; frm_id?: string | number };
      cast_skip_arr?: { cast_s?: number | string };
      last_watch_position?: Position | null;
    };
  }
  interface Position {
    last_second?: number;
    percent?: number;
  }
  interface StatReply {
    visitpost?: { type?: string; formAction?: string };
  }
  interface WatchInfo {
    statUrl: string;
    frmId: string | number | undefined;
    movieId: string | undefined;
    movieType: 'serial' | 'film';
    castS: number;
    nextUid: string | null;
    saved: Position | null;
  }
  type Finished = Record<string, { next: string; at: number }>;

  interface Request {
    method: string;
    url: string;
    path: string | null;
  }
  interface Progress {
    info: WatchInfo | null;
    watchUid: string | null;
    statUrl: string | null;
    used: Record<string, boolean>;
    credits: boolean;
    hiddenAt: number;
    last: { t: number; at: number } | null;
    log: string[];
  }
  interface Command {
    id: string;
    js: string;
  }
  interface Installed {
    site: string;
    version: string;
    readState(): State;
    adapter: Adapter;
    progress: Progress;
  }
}

declare namespace Gateway {
  interface Route {
    prefix: string;
    host: string;
    iran: boolean;
  }
  interface Site {
    name: string;
    port: number;
    home: string;
    media: boolean;
    routes: Route[];
    shim: string;
    rewrite(body: string, origin: string, route: Pick<Route, 'prefix'>): string;
    unrewrite(text: string, origin: string): string;
  }
  interface DebugState {
    cmds: Tvfix.Command[];
    reports: { seq: number; [field: string]: unknown }[];
    seq: number;
    cmdSeq: number;
  }

  // The parts of Filimo's replies that the gateway changes. Every one can be missing.
  interface Episode {
    serial?: { part?: string | number };
    movie_title?: string;
  }
  interface SeriesReply {
    data?: { episodeBySeason?: { data?: (Episode | null)[] } };
  }
  interface Source {
    src?: string;
    type?: string;
    label?: string;
    default?: boolean;
  }
  type Playable = Source & { src: string };
  interface Watch {
    movie_src?: (Source | null | (Source | null)[])[];
    moviePseudo?: { stream?: Source[] | null } | null;
  }
  interface WatchReply {
    data?: Watch & { attributes?: Watch };
  }
}
