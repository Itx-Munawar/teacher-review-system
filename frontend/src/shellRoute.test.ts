// The static home skeleton must only show on the home page (public/shell-route.js),
// and the saved-list note says how old an old copy is (asOfLabel).
import fs from 'node:fs';
import path from 'node:path';
import { asOfLabel } from './components/TeacherSidebar';

const script = fs.readFileSync(path.join(__dirname, '..', 'public', 'shell-route.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const runAt = (pathname: string) => {
    document.documentElement.className = '';
    window.history.replaceState(null, '', pathname);
    new Function(script)();
    return document.documentElement.classList.contains('no-shell');
};

describe('home skeleton only on the home page', () => {
    afterEach(() => { window.history.replaceState(null, '', '/'); document.documentElement.className = ''; });

    it('keeps the skeleton on / and hides it on every other route', () => {
        expect(runAt('/')).toBe(false);
        expect(runAt('/teacher/53')).toBe(true);
        expect(runAt('/admin')).toBe(true);
        expect(runAt('/privacy')).toBe(true);
        expect(runAt('/?search=ali')).toBe(false);
    });

    it('index.html loads it as a blocking external script before the shell, with the hiding rule', () => {
        const tag = html.indexOf('<script src="/shell-route.js"></script>');
        expect(tag).toBeGreaterThan(-1);
        expect(tag).toBeLessThan(html.indexOf('</head>'));
        expect(html).toContain('.no-shell .app-shell { display: none; }');
        expect(html.indexOf('class="app app-shell"')).toBeGreaterThan(tag);
    });
});

describe('asOfLabel', () => {
    const now = Date.parse('2026-11-28T12:00:00Z');
    it('says nothing for a copy under a day old, or no date', () => {
        expect(asOfLabel(now - 60 * 60 * 1000, now)).toBe('');
        expect(asOfLabel(null, now)).toBe('');
    });
    it('gives the date for an older copy', () => {
        expect(asOfLabel(Date.parse('2026-11-21T12:00:00Z'), now)).toBe(' (as of 21 Nov)');
    });
});
