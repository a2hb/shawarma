import { expect, test } from 'vitest';
import { PROBLEM_MAX, problemText, reportProblemUrl } from './report';

const at = new Date('2026-10-20T08:15:30.123Z');

test('the report says what was shown, on which page, and when', () => {
  expect(problemText(" Couldn't reach the payment service. ", '/', at))
    .toBe("What I saw: Couldn't reach the payment service.\nPage: /\nTime: 2026-10-20T08:15:30Z\n\n");
});

test('the link opens the contact page from the app with the report in it', () => {
  const url = new URL(reportProblemUrl('Export failed & stopped', '/', at), 'https://shawarma.example');
  expect(url.pathname).toBe('/contact');
  expect(url.searchParams.get('from')).toBe('app');
  expect(url.searchParams.get('problem')).toBe(problemText('Export failed & stopped', '/', at));
});

test('a very long error is cut so the person still has room to write', () => {
  const text = problemText('x'.repeat(PROBLEM_MAX * 3), '/', at);
  expect(text.length).toBeLessThan(PROBLEM_MAX + 100);
});
