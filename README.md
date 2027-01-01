# satranc.jopseps.com

A minimal chess page (Turkish UI): play Stockfish in your browser, with evaluation, move labels, hints, unlimited take-backs and PGN/FEN copy-paste. Or play a friend over a link, with clocks. The page is static files; online games run in one Cloudflare Durable Object each (`server/`).

## Run

```bash
npm install
npm run dev
npm test
```

## Credits

- [Stockfish](https://stockfishchess.org) 19 by the Stockfish developers, WebAssembly build [stockfish.js](https://github.com/nmrugg/stockfish.js) by Nathan Rugg and Chess.com. GPL-3.0.
- Chess pieces ("cburnett") by Colin M.L. Burnett, GPLv2+, taken from [Lichess](https://github.com/lichess-org/lila).
- Board letters and numbers: [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), Copyright 2020 The JetBrains Mono Project Authors, [SIL Open Font License 1.1](https://openfontlicense.org). Cut down to the 16 characters used.
- Known opening moves: [chess-openings](https://github.com/lichess-org/chess-openings) by Lichess, CC0.
- [chess.js](https://github.com/jhlywa/chess.js), BSD-2-Clause:

  > Copyright (c) 2025, Jeff Hlywa (jhlywa@gmail.com)
  > All rights reserved.
  > 
  > Redistribution and use in source and binary forms, with or without
  > modification, are permitted provided that the following conditions are met:
  > 
  > 1. Redistributions of source code must retain the above copyright notice,
  >    this list of conditions and the following disclaimer.
  > 2. Redistributions in binary form must reproduce the above copyright notice,
  >    this list of conditions and the following disclaimer in the documentation
  >    and/or other materials provided with the distribution.
  > 
  > THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
  > AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
  > IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
  > ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
  > LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
  > CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
  > SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
  > INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
  > CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
  > ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
  > POSSIBILITY OF SUCH DAMAGE.

## License

GPL-3.0-or-later, see [LICENSE](LICENSE).
