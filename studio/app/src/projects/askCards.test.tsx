// The question screen's four cards: which card is chosen, what a tap opens, the board's scenes and its one request.
import { afterEach, describe, expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MAX_SCENES } from '@shawarma/shared';
import { ar } from '../i18n/ar';
import { registerCatalogue, setLang } from '../i18n';
import {
  addScene, ASK_CARDS, boardRequest, chooseCard, defaultScenes, firstCard, noteStartCard, removeScene, sceneIdeasLeft, SCENE_NAME_MAX, startCardAsked, takeStartCard,
} from './askCards';
import { AskFirst } from './AskFirst';

registerCatalogue('ar', ar);
afterEach(() => setLang('en'));

describe('choosing a card', () => {
  test('four cards, in their order', () => {
    expect(ASK_CARDS).toEqual(['describe', 'board', 'someone', 'ready']);
  });
  test('Describe it is chosen when the screen opens, unless a link asked for another card', () => {
    expect(firstCard(null)).toBe('describe');
    expect(firstCard('board')).toBe('board');
    expect(firstCard('someone')).toBe('someone');
  });
  test('with the chat off, only the ready tracks can start a track', () => {
    expect(firstCard(null, true)).toBe('ready');
    expect(firstCard('board', true)).toBe('ready');
  });
  test('a tap shows only that card\'s panel; the ready tracks open the wall and keep the panel', () => {
    expect(chooseCard('describe', 'board')).toEqual({ panel: 'board', wall: false });
    expect(chooseCard('board', 'someone')).toEqual({ panel: 'someone', wall: false });
    expect(chooseCard('someone', 'someone')).toEqual({ panel: 'someone', wall: false });
    expect(chooseCard('board', 'ready')).toEqual({ panel: 'board', wall: true });
  });
  test('/open?start=board asks for the board card once; an unknown card is ignored', () => {
    noteStartCard('?start=nothing');
    expect(startCardAsked()).toBe(false);
    noteStartCard('?start=board');
    expect(startCardAsked()).toBe(true);
    expect(takeStartCard()).toBe('board');
    expect(takeStartCard()).toBeNull();
  });
});

describe('the board\'s scenes', () => {
  test('it starts with Tavern, Travel, Fight, Boss, Rest, and its request is the one the board has always sent', () => {
    expect(defaultScenes()).toEqual(['Tavern', 'Travel', 'Fight', 'Boss', 'Rest']);
    expect(boardRequest(defaultScenes())).toBe('Music for our Friday game: tavern, travel, fight, boss, rest');
  });
  test('Arabic: the scenes in Arabic, joined with «،»', () => {
    setLang('ar');
    expect(defaultScenes()).toEqual(['الخان', 'السفر', 'القتال', 'الوحش الأخير', 'الراحة']);
    expect(boardRequest(defaultScenes(), 'ar')).toBe('موسيقى للعبتنا يوم الجمعة: الخان، السفر، القتال، الوحش الأخير، الراحة');
  });
  test('a scene is added trimmed and short, never twice, and the board keeps at most 12', () => {
    expect(addScene(['Tavern'], '  Dark   forest ')).toEqual(['Tavern', 'Dark forest']);
    expect(addScene(['Tavern'], 'tavern')).toEqual(['Tavern']);
    expect(addScene(['Tavern'], '   ')).toEqual(['Tavern']);
    expect(addScene([], 'x'.repeat(60))[0]).toHaveLength(SCENE_NAME_MAX);
    const full = Array.from({ length: MAX_SCENES }, (_, i) => `S${i}`);
    expect(addScene(full, 'One more')).toEqual(full);
  });
  test('a scene is removed; the ideas offered are the ones not on the board', () => {
    expect(removeScene(['Tavern', 'Boss'], 'Boss')).toEqual(['Tavern']);
    expect(sceneIdeasLeft(defaultScenes())).toEqual(['Dungeon', 'Market', 'Victory', 'Sad moment']);
    expect(sceneIdeasLeft(['market'])).toEqual(['Dungeon', 'Victory', 'Sad moment']);
  });
});

describe('the screen', () => {
  const noop = async () => {};
  test('title, line, four equal cards, and only the chosen card\'s panel (Describe it first)', () => {
    const html = renderToStaticMarkup(<AskFirst phone={false} onAsk={noop} onPick={noop} />);
    expect(html).toContain('What do you want to hear?');
    expect(html).toContain('Pick how to start.');
    for (const name of ['Describe it', 'Game night board', 'For someone', 'Start from a ready track']) expect(html).toContain(name);
    expect(html.match(/class="ask-card[ "]/g)).toHaveLength(4);
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    // the Describe it panel: the box, the ideas and Make my track; no board, no someone steps
    expect(html).toContain('id="ask-words"');
    expect(html).toContain('Make my track');
    expect(html).not.toContain('Which scenes does your game need?');
    expect(html).not.toContain('Make the board');
    expect(html).not.toContain('What is the occasion?');
    // the seven different starts are gone: no board link, no lone someone card, no ready-track link
    expect(html).not.toContain('Game night? Make a scene board');
    expect(html).not.toContain('Make a track for someone');
    // the ready tracks are the fourth card (a link to the wall, as it always was)
    expect(html.match(/href="#ready"/g)).toHaveLength(1);
  });
  test('the board card shows only the board panel', () => {
    const html = renderToStaticMarkup(<AskFirst phone={false} onAsk={noop} onPick={noop} startCard="board" />);
    expect(html).toContain('Which scenes does your game need?');
    expect(html).toContain('One request makes every scene. Each scene loops; tap another to switch.');
    expect(html).toContain('Make the board');
    expect(html).toContain('Add scene');
    for (const s of ['Tavern', 'Travel', 'Fight', 'Boss', 'Rest']) expect(html).toContain(`Remove ${s}`);
    expect(html).not.toContain('id="ask-words"');
    expect(html).not.toContain('Make my track');
  });
  test('with the chat off the screen is the ready tracks (no card needs the chat)', () => {
    const html = renderToStaticMarkup(<AskFirst phone={false} onAsk={noop} onPick={noop} noChat />);
    expect(html).toContain('Tap to hear. Then make it yours.');
    expect(html).not.toContain('Game night board');
    expect(html).not.toContain('For someone');
  });
  test('Arabic: the four cards in Saudi Arabic', () => {
    setLang('ar');
    const html = renderToStaticMarkup(<AskFirst phone={false} onAsk={noop} onPick={noop} />);
    expect(html).toContain('وش تبغى تسمع؟');
    for (const name of ['اوصفه', 'لوحة ليلة اللعب', 'لشخص تحبه', 'ابدأ من لحن جاهز']) expect(html).toContain(name);
    expect(html).not.toMatch(/[أا]غني/);
  });
});
