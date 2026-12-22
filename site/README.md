# Site

The source of https://creste.dev/alibi.

- `public/`: the built page, served as static files under `/alibi/`. It's committed, so deploying needs no build.
- `src/alibi/App.tsx`: the page. `src/shared/` has the layout, colours and fonts, taken from Chute's page.
- `src/ui/`: components from 21st.dev, restyled: [Terminal](https://21st.dev/@dillionverma/components/terminal), [Tabs](https://21st.dev/@shadcn), [Table](https://21st.dev/@shadcn). All MIT.

```sh
npm install && npm run build   # only after changing src/
npx wrangler deploy            # uploads public/ as the alibi-site Worker
```

creste.dev reaches it through the `creste-paths` Worker, which sends `/alibi` to `alibi-site`.
