# Third-party notices

Ronin Canvas is licensed under the Apache License 2.0 (see LICENSE). It ships with the components below,
each under its own licence. Licences were read from each package's own `package.json` and licence file
in `node_modules` on 2026-12-25 (`node scripts/licenses.mjs` prints the table at the end and fails on
GPL, AGPL, LGPL or SSPL licences; none are present).

## Shipped in the app

These are bundled into `dist/` and into the single-file build `ronin-canvas.html`.

| Component | Version | Licence | Used for |
| --- | --- | --- | --- |
| @dagrejs/dagre | 3.1.5 | MIT | Mermaid flowchart layout |
| @dagrejs/graphlib | 4.1.0 | MIT | graph structure used by dagre (bundled inside dagre's build) |
| marked | 18.4.4 | MIT | Markdown lexer for notes (only its tokens are used; nothing is rendered as HTML) |
| prismjs | 1.30.0 | MIT | syntax highlighting tokens for code blocks |
| rbush | 4.0.1 | MIT | spatial index for culling and hit-testing |
| quickselect | 3.0.0 | ISC | selection algorithm used by rbush |
| IBM Plex Sans Condensed (via @fontsource/ibm-plex-sans-condensed 5.3.1) | 2019 release | OFL-1.1 | interface and drawing text; Latin subset, weights 400, 400 italic, 500, 600, embedded in the build |
| IBM Plex Mono (via @fontsource/ibm-plex-mono 5.3.2) | 2017 release | OFL-1.1 | code blocks; Latin subset, weights 400, 400 italic, 500, embedded in the build |

### Content credit

The example drawing "Ronin Swarm architecture" (`src/examples.ts`, screenshots 01, 02, 05, 06 and 09)
redraws the package and runtime structure described in `ARCHITECTURE.md` of Ronin Swarm, another
RONIN Labs project (Apache-2.0). Its note and SQL code block are illustrations written for this example,
not Ronin Swarm's source. The service-status data in `examples/plugins/service-status/status.fixture.json`
is made up and marked as fixture data.

## @dagrejs/dagre 3.1.5 (MIT)

```text
Copyright (c) 2012-2014 Chris Pettitt

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## @dagrejs/graphlib 4.1.0 (MIT)

```text
Copyright (c) 2012-2014 Chris Pettitt

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## marked 18.4.4 (MIT)

```text
# License information

## Contribution License Agreement

If you contribute code to this project, you are implicitly allowing your code
to be distributed under the MIT license. You are also implicitly verifying that
all code is your original work. `</legalese>`

## Marked

Copyright (c) 2018+, MarkedJS (https://github.com/markedjs/)
Copyright (c) 2011-2018, Christopher Jeffrey (https://github.com/chjj/)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## Markdown

Copyright © 2004, John Gruber
http://daringfireball.net/
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
* Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
* Neither the name “Markdown” nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

This software is provided by the copyright holders and contributors “as is” and any express or implied warranties, including, but not limited to, the implied warranties of merchantability and fitness for a particular purpose are disclaimed. In no event shall the copyright owner or contributors be liable for any direct, indirect, incidental, special, exemplary, or consequential damages (including, but not limited to, procurement of substitute goods or services; loss of use, data, or profits; or business interruption) however caused and on any theory of liability, whether in contract, strict liability, or tort (including negligence or otherwise) arising in any way out of the use of this software, even if advised of the possibility of such damage.
```

## prismjs 1.30.0 (MIT)

```text
MIT LICENSE

Copyright (c) 2012 Lea Verou

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## rbush 4.0.1 (MIT)

```text
MIT License

Copyright (c) 2024 Volodymyr Agafonkin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## quickselect 3.0.0 (ISC)

```text
ISC License

Copyright (c) 2024, Vladimir Agafonkin

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

## IBM Plex Sans Condensed and IBM Plex Mono (OFL-1.1)

The font files are the WOFF2 files of the @fontsource packages, copied by `scripts/vendor-fonts.mjs`
into `src/assets/fonts/` together with their licence texts (`OFL-IBMPlexSansCondensed.txt`,
`OFL-IBMPlexMono.txt`). The fonts are not modified and are not sold on their own.

```text
Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-ThinItalic.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-ExtraLight.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-ExtraLightItalic.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-Light.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-LightItalic.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-Regular.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-Italic.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-Medium.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-MediumItalic.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-SemiBold.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-SemiBoldItalic.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-Bold.ttf: Copyright 2019 IBM Corp. All rights reserved. IBMPlexSansCondensed-BoldItalic.ttf: Copyright 2019 IBM Corp. All rights reserved.

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

IBM Plex Mono is under the same licence text, with this copyright line:

```text
Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-ThinItalic.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-ExtraLight.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-ExtraLightItalic.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-Light.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-LightItalic.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-Regular.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-Italic.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-Medium.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-MediumItalic.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-SemiBold.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-SemiBoldItalic.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-Bold.ttf: Copyright 2017 IBM Corp. All rights reserved. IBMPlexMono-BoldItalic.ttf: Copyright 2017 IBM Corp. All rights reserved.
```

## Every installed package

Development packages (build tools, type definitions, the browser driver for tests) are not shipped in
the app. lightningcss (MPL-2.0, a file-level copyleft licence) is a CSS tool used by Vite at build time;
its code is not part of the output. Optional packages for other platforms are listed with the licence
recorded in `package-lock.json`.

| Package | Version | Licence (from its package.json) | Use |
| --- | --- | --- | --- |
| @dagrejs/dagre | 3.1.5 | MIT | shipped in the app |
| @dagrejs/graphlib | 4.1.0 | MIT | shipped in the app |
| marked | 18.4.4 | MIT | shipped in the app |
| prismjs | 1.30.0 | MIT | shipped in the app |
| quickselect | 3.0.0 | ISC | shipped in the app |
| rbush | 4.0.1 | MIT | shipped in the app |
| @fontsource/ibm-plex-mono | 5.3.2 | OFL-1.1 | development |
| @fontsource/ibm-plex-sans-condensed | 5.3.1 | OFL-1.1 | development |
| @oxc-project/types | 0.164.0 | MIT | development |
| @rolldown/binding-android-arm-eabi | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-android-arm64 | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-darwin-arm64 | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-darwin-x64 | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-freebsd-x64 | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-linux-arm-gnueabihf | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-linux-arm64-gnu | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-linux-arm64-musl | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-linux-ppc64-gnu | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-linux-s390x-gnu | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-linux-x64-gnu | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-linux-x64-musl | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-openharmony-arm64 | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-wasm32-wasi | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-win32-arm64-msvc | 1.6.0 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| @rolldown/binding-win32-x64-msvc | 1.6.0 | MIT | development |
| @rolldown/pluginutils | 1.1.2 | MIT | development |
| @types/node | 24.19.5 | MIT | development |
| @types/prismjs | 1.26.6 | MIT | development |
| @types/rbush | 4.0.0 | MIT | development |
| @typescript/typescript-aix-ppc64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-android-arm64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-darwin-arm64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-darwin-x64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-freebsd-arm64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-freebsd-x64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-linux-arm | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-linux-arm64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-linux-loong64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-linux-mips64el | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-linux-ppc64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-linux-riscv64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-linux-s390x | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-linux-x64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-netbsd-arm64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-netbsd-x64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-openbsd-arm64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-openbsd-x64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-sunos-x64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-win32-arm64 | 7.1.2 | Apache-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| @typescript/typescript-win32-x64 | 7.1.2 | Apache-2.0 | development |
| detect-libc | 2.1.2 | Apache-2.0 | development |
| fdir | 6.5.0 | MIT | development |
| fsevents | 2.3.3 | MIT | development (optional, not installed on this platform; licence from package-lock.json) |
| lightningcss | 1.33.0 | MPL-2.0 | development |
| lightningcss-android-arm64 | 1.33.0 | MPL-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| lightningcss-darwin-arm64 | 1.33.0 | MPL-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| lightningcss-darwin-x64 | 1.33.0 | MPL-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| lightningcss-freebsd-x64 | 1.33.0 | MPL-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| lightningcss-linux-arm-gnueabihf | 1.33.0 | MPL-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| lightningcss-linux-arm64-gnu | 1.33.0 | MPL-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| lightningcss-linux-arm64-musl | 1.33.0 | MPL-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| lightningcss-linux-x64-gnu | 1.33.0 | MPL-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| lightningcss-linux-x64-musl | 1.33.0 | MPL-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| lightningcss-win32-arm64-msvc | 1.33.0 | MPL-2.0 | development (optional, not installed on this platform; licence from package-lock.json) |
| lightningcss-win32-x64-msvc | 1.33.0 | MPL-2.0 | development |
| nanoid | 3.3.20 | MIT | development |
| napi-windows-process-start-time | 0.1.0 | MIT | development |
| picocolors | 1.1.1 | ISC | development |
| picomatch | 4.0.7 | MIT | development |
| playwright-core | 1.66.1 | Apache-2.0 | development |
| postcss | 8.5.35 | MIT | development |
| rolldown | 1.6.0 | MIT | development |
| source-map-js | 1.3.0 | BSD-3-Clause | development |
| tinyglobby | 0.2.17 | MIT | development |
| typescript | 7.1.2 | Apache-2.0 | development |
| undici-types | 7.24.6 | MIT | development |
| vite | 8.4.6 | MIT | development |

77 packages.
