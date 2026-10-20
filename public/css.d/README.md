# public/css.d: app.css fragments

Served after `public/app.css` as one stylesheet (`/assets/app.<hash>.css`), `*.css` sorted by the bytes of the name
(see `public/app.d/README.md`). A fragment's rules come after app.css's, so at equal specificity they win.
