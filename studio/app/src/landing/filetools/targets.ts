// The levels the loudness tool can bring files to. Checked: Spotify plays at -14 LUFS (support.spotify.com,
// "Loudness normalization"), Apple asks podcasts for -16 (podcasters.apple.com, "Audio requirements"), European TV
// is -23 (EBU R 128). -18 is ours: quiet enough to leave room for a game's or a video's own sounds.
import type { MessageKey } from '../../i18n';

export const LEVELS: readonly { lufs: number; key: MessageKey }[] = [
  { lufs: -14, key: 'made.file.level.music' },
  { lufs: -16, key: 'made.file.level.podcast' },
  { lufs: -18, key: 'made.file.level.under' },
  { lufs: -23, key: 'made.file.level.tv' },
];
