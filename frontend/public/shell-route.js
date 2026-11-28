// Runs before first paint (loaded without async/defer in index.html <head>).
// The static loading shell inside #root is the home page's layout; on any
// other route (a /teacher/:id link, /admin, /privacy, ...) it would flash the
// wrong page, so it is hidden there. An external file because the CSP only
// allows scripts from 'self' (no inline scripts).
if (window.location.pathname !== '/') document.documentElement.classList.add('no-shell');
