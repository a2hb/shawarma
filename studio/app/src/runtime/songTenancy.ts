// One runtime document per song: code from one song (a remix of someone else's track, say) must never share a JS
// realm with the user's next song. A song can leave timers running and patch globals or prototypes, and so watch
// every later song's code and sample links. This records whose code ran in the current document, so the client
// (client.ts forSong) can replace the document when another song is opened.

const MIXED = '\u0000mixed';

export class SongTenancy {
  /** The song the app has open now ('' until it says). */
  private wanted = '';
  /** The song whose code ran in the current document; null: none yet (a fresh document). */
  private resident: string | null = null;
  /** Bumped whenever the open song changes: song code asked for under an older one is never sent. */
  epoch = 0;

  /** The app opened song `key`. True: the current document has run another song's code and must be replaced. */
  open(key: string): boolean {
    if (key !== this.wanted) { this.wanted = key; this.epoch++; }
    return this.resident !== null && this.resident !== key;
  }

  /** Song code is being sent to the current document. */
  ran() {
    if (this.resident === null) this.resident = this.wanted;
    else if (this.resident !== this.wanted) this.resident = MIXED;   // never equal to a song: the next open() replaces it
  }

  /** A new document was loaded: no song's code has run in it. */
  fresh() { this.resident = null; }
}
