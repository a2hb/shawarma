// /learn in English (LearnIndex.tsx draws it, over the list of guides; an Arabic learnIndex.ar.tsx sits next to it).
import type { GuideText } from './types';

export const LEARN_INDEX_EN: Omit<GuideText, 'Body'> = {
  title: 'Learn the music code',
  lede: () => <>These guides teach the code behind every track, for people who like to tinker. Every track in Shawarma is code: short patterns of sounds and notes that keep playing while you change them. You never need it to make music, but here you learn to read it and write it.</>,
};
