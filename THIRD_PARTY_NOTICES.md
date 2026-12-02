# Third-party notices

SimplCRM is released under the [MIT License](LICENSE). Some files in this repository
come from other projects, and some assets belong to other companies. They are listed
here with the terms they are used under. Packages installed by npm are not copied into
the repository and carry their own licences in `node_modules`.

## BoardUI components and styles

These paths hold source from BoardUI's free component library, installed with
`npx boardui@latest add` and changed locally where marked `SimplCRM edit`:

- `web/src/components/base/` (avatar, badges, buttons, divider, dropdown, input,
  notification, popover, segmented control, skeleton, textarea, toast, tooltip)
- `web/src/components/foundations/` (direction)
- `web/src/styles/theme.css`, `web/src/styles/typography.css` and
  `web/src/styles/boardui-base.css` (BoardUI's design tokens and the part of its global
  styles the components need)

`web/src/styles/brand.css` is SimplCRM's own.

BoardUI publishes its free component source under the MIT licence
(<https://boardui.com/license>). No copyright line ships with the source or with the
`boardui` npm package, so the notice below names BoardUI as the holder.

```
MIT License

Copyright (c) BoardUI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## shadcn/ui chart

`web/src/components/kit/chart.tsx` is adapted from the chart component of shadcn/ui
(<https://ui.shadcn.com>), moved onto BoardUI's tokens.

```
MIT License

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Firebase and Stripe logos

`site/public/icons/firebase.svg` and `site/public/icons/stripe.svg` are the logos of
Firebase, a trademark of Google LLC, and of Stripe, a trademark of Stripe, Inc. They
are used only to name the services SimplCRM integrates with. They are not covered by
this repository's MIT licence, and their use implies no endorsement by or affiliation
with either company.

## Fonts

Installed from npm through Fontsource and served with the apps; not copied into the
repository.

- **Inter** (web app, `@fontsource-variable/inter`): Copyright 2016 The Inter Project
  Authors (<https://github.com/rsms/inter>), licensed under the SIL Open Font License,
  Version 1.1 (<https://openfontlicense.org>).
- **Geist Mono** (marketing site, `@fontsource-variable/geist-mono`): Copyright 2024 The
  Geist Project Authors (<https://github.com/vercel/geist-font>), licensed under the SIL
  Open Font License, Version 1.1.

## Remix Icon

The web app's icons come from Remix Icon through the `@remixicon/react` package:
Copyright (c) 2017-2026 Remix Design, licensed under the Remix Icon License v1.0
(<https://github.com/Remix-Design/RemixIcon/blob/master/License>). This project uses
icons from Remix Icon (<https://remixicon.com>) as interface elements only. The licence
permits that use; it does not permit selling the icons on their own, building a
competing icon set from them, or using them as a logo. Those restrictions continue to
apply to anyone who reuses this repository.
