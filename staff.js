// The drill's notes on a treble staff, so a scale run is also sight-reading practice.
// A rhythm drill is written out as sheet music: note values, stems, beams by the beat, flags, dots, ties, triplets, rests,
// slurs, bar lines and a time signature. Any other drill has no written rhythm, so it shows pitch only: noteheads without stems.
// Accidentals: the key signature comes from the drill's key (minor keys use the natural-minor signature). Without bar
// lines, a note that differs from it always shows its accidental; with them, an accidental lasts to the end of its bar,
// as in print. A note that goes back to the signature after an altered one on the same line or space gets a courtesy
// accidental (A melodic minor coming down: G♮ after G♯). No key → no signature, same rule.
// Works in the browser (window.Staff) and in Node (module.exports) for testing.
(function (root) {
  const LETTERS = "CDEFGAB";
  const ACC = { "": 0, "♯": 1, "♭": -1, "𝄪": 2, "𝄫": -2 };
  // Diatonic step = octave * 7 + letter (C4 = 28). The treble staff's lines run E4 (30) to F5 (38).
  const BOTTOM = 30, TOP = 38;
  // Where each sharp and flat of a key signature sits on the treble staff
  const SHARP_ORDER = [[3, 38], [0, 35], [4, 39], [1, 36], [5, 33], [2, 37], [6, 34]]; // F5 C5 G5 D5 A4 E5 B4
  const FLAT_ORDER = [[6, 34], [2, 37], [5, 33], [1, 36], [4, 32], [0, 35], [3, 31]]; // B4 E5 A4 D5 G4 C5 F4

  // Glyph outlines from the Bravura font (© Steinberg Media Technologies GmbH, SIL Open Font License 1.1),
  // converted from VexFlow 4.2.5's src/fonts/bravura_glyphs.ts. Units: 360 = one staff space; y = 0 is the note's line
  // (the G line for the clef).
  const G = {
    "clef": { w: 966, d: "M541 -598C539 -615 541 -616 550 -625C706 -770 824 -953 824 -1174C824 -1299 789 -1423 730 -1509C708 -1541 671 -1581 655 -1581C635 -1581 590 -1544 562 -1512C455 -1394 420 -1214 420 -1064C420 -981 431 -887 441 -828C444 -811 445 -808 428 -793C220 -622 0 -416 0 -125C0 125 171 363 524 363C557 363 595 360 624 354C639 351 642 350 645 367C662 464 684 589 684 657C684 870 540 896 455 896C377 896 340 873 340 854C340 844 353 840 386 829C431 816 482 778 482 694C482 615 432 547 344 547C248 547 190 624 190 713C190 806 246 948 464 948C560 948 747 904 747 660C747 577 721 441 706 351C703 334 704 336 724 327C870 269 966 147 966 -16C966 -200 831 -363 619 -363C582 -363 582 -363 577 -389ZM677 -1358C724 -1358 763 -1319 763 -1240C763 -1080 626 -950 513 -851C503 -842 497 -844 494 -863C488 -900 485 -949 485 -995C485 -1220 589 -1358 677 -1358ZM520 -377C524 -350 524 -351 498 -343C372 -300 289 -186 289 -63C289 66 357 158 455 192C467 196 484 200 494 200C505 200 511 193 511 184C511 174 500 170 490 166C429 140 386 78 386 12C386 -71 442 -132 530 -157C553 -163 556 -161 559 -145L631 284C634 300 632 300 611 304C588 308 559 311 530 311C278 311 115 171 115 -29C115 -114 130 -228 249 -363C336 -459 402 -513 469 -567C484 -579 487 -577 490 -562ZM619 -148C616 -166 618 -170 635 -168C752 -158 848 -60 848 66C848 157 793 230 713 271C696 279 693 279 690 262Z" },
    "1": { w: 359, d: "M341 -170C351 -174 359 -186 359 -194L359 -297C359 -304 354 -308 348 -308C346 -308 344 -308 341 -307C341 -307 312 -295 305 -294C295 -294 285 -301 285 -312L285 -488C285 -497 276 -504 265 -504C251 -504 242 -497 242 -488L242 -301C240 -287 236 -268 223 -259C206 -249 157 -229 132 -223C120 -223 115 -240 115 -252L115 -425C115 -433 105 -441 95 -441C81 -441 72 -433 72 -425L72 -230C72 -210 63 -196 55 -192C46 -187 17 -176 17 -176C7 -173 0 -161 0 -153L0 -50C0 -42 4 -37 13 -37L16 -39C17 -39 39 -48 50 -53L52 -55C63 -55 72 -40 72 -29L72 114C72 130 65 143 56 147C48 150 17 163 17 163C7 166 0 177 0 186L0 288C0 297 4 301 13 301L16 300C17 300 37 291 50 287C52 285 53 285 55 285C65 285 72 301 72 308L72 485C72 494 81 501 91 501C105 501 115 494 115 485L115 285C115 266 122 256 130 253L217 217C217 217 219 217 219 217L222 216C235 216 242 233 242 242L242 422C242 431 251 438 261 438C276 438 285 431 285 422L285 217C285 206 291 189 301 184C311 180 341 168 341 168C351 164 359 153 359 144L359 42C359 35 354 30 348 30C346 30 344 30 341 32L304 46C295 46 285 37 285 20L285 -114C285 -124 292 -151 304 -156ZM242 65C233 94 166 122 132 122C124 122 117 120 115 115C112 109 111 78 111 43C111 -1 112 -52 115 -63C118 -88 184 -118 220 -118C230 -118 239 -115 242 -109C245 -102 248 -66 248 -27C248 12 245 52 242 65Z" },
    "-1": { w: 325, d: "M17 245C22 251 26 252 30 252C35 252 39 249 39 249C82 225 117 186 153 161C281 72 325 -16 325 -82C325 -164 262 -216 196 -220C171 -220 137 -209 117 -196C108 -189 92 -176 85 -176C82 -176 81 -176 78 -177C68 -181 62 -192 62 -202C63 -233 72 -579 72 -608C72 -624 59 -632 45 -632C24 -632 1 -618 0 -592C0 -592 6 230 17 245ZM68 117C68 117 63 30 63 -27C63 -50 65 -68 66 -73C76 -102 134 -144 167 -144C209 -144 226 -96 226 -60C226 17 160 95 98 134C92 137 88 138 84 138C71 138 68 124 68 117Z" },
    "0": { w: 242, d: "M203 -261C200 -261 199 -259 197 -259C197 -259 105 -226 68 -226C59 -226 53 -228 53 -233L53 -474C53 -484 45 -491 36 -491L17 -491C7 -491 0 -484 0 -474L0 268C0 276 4 281 13 281L16 279C17 279 20 279 22 278C42 269 122 235 164 235C179 235 189 239 189 251L189 465C189 475 196 482 206 482L225 482C233 482 242 475 242 465L242 -258C242 -265 236 -269 230 -269C229 -269 226 -269 225 -268ZM53 -56C53 -76 141 -114 176 -114C184 -114 189 -112 189 -107L189 42C189 68 107 101 71 101C60 101 53 98 53 92Z" },
    "2": { w: 356, d: "M274 46C258 37 206 9 206 -1C206 -22 253 -43 274 -50C275 -50 276 -50 278 -50L287 -49C304 -49 331 -52 346 -63C353 -71 356 -92 356 -115C356 -174 351 -183 292 -183C266 -183 240 -180 233 -173C228 -168 226 -143 226 -117C219 -101 196 -49 179 -49C158 -49 135 -96 130 -117C130 -141 125 -167 118 -173C112 -180 89 -183 66 -183C42 -183 16 -180 7 -173C3 -170 0 -145 0 -120C0 -94 3 -68 7 -63C17 -55 43 -49 68 -49C73 -49 78 -50 82 -50C98 -42 150 -13 150 -3C150 16 104 39 84 46L69 46C43 46 16 49 7 56C3 60 0 85 0 111C0 137 3 163 7 166C17 174 40 180 65 180C86 180 109 176 118 166C127 158 130 134 130 111C130 109 131 107 132 105C141 85 158 45 177 45C196 45 220 91 226 111C226 137 228 161 233 166C243 174 266 180 291 180C346 180 356 166 356 114C356 89 351 63 346 56C338 49 312 46 288 46Z" },
    "-2": { w: 592, d: "M452 -217C426 -217 408 -207 384 -194C374 -189 363 -176 350 -176C347 -176 344 -176 343 -177C333 -180 328 -190 328 -202C328 -232 337 -579 337 -606C337 -622 324 -629 310 -629C291 -629 268 -616 265 -592C265 -592 266 -395 269 -194C248 -209 223 -217 196 -217L187 -217C160 -217 143 -207 120 -194C108 -189 98 -176 85 -176C82 -176 81 -176 78 -177C68 -180 62 -190 62 -202C62 -232 72 -579 72 -606C72 -622 59 -629 45 -629C24 -629 1 -616 0 -592C0 -592 7 232 17 245C22 251 26 252 30 252C35 252 39 249 39 249C84 226 120 186 153 161C206 124 246 85 274 50C276 158 279 240 284 245C288 251 292 252 295 252C300 252 304 249 304 249C348 226 383 186 416 163C546 72 592 -16 592 -82C592 -163 528 -216 461 -217ZM96 134C92 137 86 138 84 138C72 138 68 124 68 115C68 115 63 30 63 -26C63 -49 65 -66 66 -72C75 -101 134 -144 168 -144C212 -144 226 -95 226 -59C226 22 161 94 96 134ZM361 134C356 137 351 138 348 138C337 138 333 124 333 115C333 115 328 16 328 -39C328 -55 328 -68 330 -72C338 -101 399 -144 433 -144C448 -144 459 -140 468 -130C481 -112 490 -88 490 -59C490 22 426 94 361 134Z" },
    "head": { w: 425, d: "M140 180C268 180 425 62 425 -60C425 -134 367 -180 285 -180C127 -180 0 -63 0 60C0 135 62 180 140 180Z" },
    "half": { w: 425, d: "M140 180C377 180 425 -13 425 -60C425 -134 366 -180 282 -180C68 -180 0 -14 0 60C0 137 60 180 140 180ZM108 125C78 125 60 109 50 92C46 84 42 73 42 63C42 -7 251 -121 318 -121C346 -121 361 -108 372 -91C376 -82 380 -73 380 -63C380 -1 177 125 108 125Z" },
    "whole": { w: 608, d: "M311 -180C120 -180 0 -101 0 -3C0 94 82 180 297 180C533 180 608 98 608 -3C608 -105 445 -180 311 -180ZM160 -91C176 -141 229 -148 274 -148C373 -148 452 -42 452 45C452 89 433 130 386 141C372 145 356 147 341 147C289 147 236 112 206 72C177 39 156 -10 156 -56C156 -68 157 -79 160 -91Z" },
    "f8u": { w: 380, d: "M343 1138C343 1138 380 1001 380 888C380 708 305 539 215 395C141 281 81 157 58 19C53 -4 42 -13 27 -13C12 -13 0 -9 0 9L0 353C95 370 232 566 284 688C305 737 318 819 318 904C318 969 308 1037 284 1102C281 1110 279 1117 279 1123C279 1146 294 1159 302 1165C311 1171 336 1162 343 1138Z" },
    "f8d": { w: 441, d: "M346 -1094C366 -1034 376 -962 376 -897C376 -812 340 -691 318 -642C265 -521 193 -405 0 -340L0 -1C0 13 12 20 23 20C36 20 55 12 58 -12C82 -148 189 -274 262 -387C353 -530 441 -701 441 -881C441 -994 412 -1096 400 -1142C396 -1158 387 -1164 377 -1164C356 -1164 331 -1136 346 -1094Z" },
    "f16u": { w: 402, d: "M392 1146C397 1139 402 1057 402 988L402 956C402 896 386 837 360 783C360 779 359 776 359 770C359 768 359 765 360 760C364 752 396 665 396 577C396 559 395 543 392 526C377 428 340 387 236 275C158 192 78 168 53 16C50 0 33 -3 24 -3C16 -3 0 1 0 12L0 570L7 570C96 573 199 576 298 778C331 847 344 917 344 992C344 1034 340 1077 333 1120C331 1126 331 1129 331 1133C331 1152 343 1171 363 1171C373 1171 383 1165 392 1146ZM301 661C278 625 253 596 223 562C156 484 89 449 59 331C58 330 58 328 58 327C58 321 66 312 78 312L89 312C177 312 255 393 302 464C328 501 341 546 341 592C341 602 341 611 340 621C337 632 337 647 330 658C328 662 318 667 311 667C307 667 304 665 301 661Z" },
    "f16d": { w: 428, d: "M346 -1132C367 -1011 367 -880 312 -768C213 -566 96 -562 7 -559L0 -559L0 -1C0 6 10 13 24 13C35 13 50 10 53 -6C88 -228 372 -289 406 -516C409 -531 410 -549 410 -567C410 -655 379 -742 374 -750C373 -753 373 -756 373 -760C373 -766 374 -769 374 -773C426 -881 428 -1022 405 -1138C397 -1171 387 -1169 370 -1169C353 -1168 341 -1156 346 -1132ZM325 -657C333 -657 343 -652 344 -647C351 -636 351 -622 354 -611C356 -600 356 -590 356 -582C356 -534 343 -491 317 -454C269 -383 177 -302 89 -302L78 -302C66 -302 58 -310 58 -317C58 -318 58 -320 59 -321C89 -439 170 -472 238 -552C268 -585 292 -613 315 -651C318 -655 321 -657 325 -657Z" },
    "r1": { w: 406, d: "M406 157L406 24C406 3 389 -13 369 -13L37 -13C16 -13 0 3 0 24L0 157C0 177 16 194 37 194L369 194C389 194 406 177 406 157Z" },
    "r2": { w: 406, d: "M406 -35L406 -167C406 -189 389 -204 369 -204L37 -204C16 -204 0 -189 0 -167L0 -35C0 -14 16 3 37 3L369 3C389 3 406 -14 406 -35Z" },
    "r4": { w: 389, d: "M112 55C135 84 156 111 174 141C177 147 183 158 183 161C183 163 183 166 181 167C179 173 173 174 166 174C160 174 148 171 143 170C141 170 138 170 137 170L125 166C50 166 1 233 1 304C1 376 63 446 168 527C180 536 194 540 206 540C216 540 226 537 228 531C229 527 230 524 230 521C230 508 219 497 207 487C189 487 173 448 170 435C166 423 164 410 164 397C164 338 194 292 255 292C297 292 344 308 369 317L370 318C376 320 379 320 382 320C386 320 389 318 389 314C389 297 351 249 336 232C281 166 236 112 236 32C236 30 236 29 236 27L238 17C238 16 238 14 238 13C243 -71 295 -140 333 -199C337 -206 338 -213 338 -220C338 -235 333 -248 333 -248C333 -248 120 -501 95 -526C88 -533 78 -537 69 -537C55 -537 40 -527 40 -507C40 -500 42 -492 46 -484C52 -468 134 -395 134 -291C134 -238 112 -176 48 -108C33 -94 27 -78 27 -66C27 -46 42 -32 42 -32Z" },
    "r8": { w: 356, d: "M193 -154C193 -207 150 -251 96 -251C43 -251 0 -207 0 -154C0 -124 17 -98 39 -81C62 -65 89 -56 117 -56C137 -56 157 -60 173 -66C193 -72 206 -78 225 -88C228 -89 230 -89 232 -89C238 -89 239 -84 239 -76C239 -72 239 -66 238 -60C233 -39 130 248 104 343C104 360 137 361 145 361C161 361 181 359 196 347C200 344 341 -161 341 -161C347 -187 354 -210 356 -217C356 -232 341 -239 338 -240C336 -240 331 -240 323 -235C312 -226 240 -140 193 -140Z" },
    "r16": { w: 461, d: "M300 -160C300 -215 256 -258 202 -258C148 -258 104 -215 104 -160C104 -101 164 -62 219 -62C258 -62 298 -75 331 -94C336 -95 338 -96 341 -96C346 -96 348 -94 348 -86C348 -63 275 151 265 173C253 200 215 217 194 217C196 212 196 207 196 203C196 148 151 105 98 105C43 105 0 148 0 203C0 262 60 301 115 301C153 301 190 288 223 271C226 271 229 274 229 279L228 281C228 282 228 282 228 282L91 690C91 690 91 691 91 691L89 693C89 706 102 720 134 720C176 720 183 703 189 687L356 138C393 16 420 -81 420 -81C420 -81 456 -207 459 -226C459 -229 461 -230 461 -232C461 -240 449 -246 446 -248C439 -248 435 -245 431 -242C420 -233 348 -147 300 -145Z" },
    "dot": { w: 144, d: "M144 0C144 -40 112 -72 72 -72C32 -72 0 -40 0 0C0 40 32 72 72 72C112 72 144 40 144 0Z" },
    "t2": { w: 613, d: "M606 131C606 114 599 111 589 111C577 111 573 117 570 127L569 128C554 164 543 192 513 192C505 192 498 190 488 187C469 180 459 179 445 171C416 160 348 137 289 137C271 137 252 140 236 145C268 94 390 50 422 42C523 14 613 -27 613 -147C613 -300 464 -366 330 -366C229 -366 140 -357 69 -275C45 -245 29 -209 29 -170C29 -150 33 -130 42 -108C63 -63 108 -29 160 -29C248 -29 261 -120 261 -156C261 -242 161 -246 161 -275C164 -295 190 -330 275 -330C403 -330 405 -233 405 -192C405 -60 297 39 193 102C114 153 58 223 33 317L32 321C32 340 48 370 69 370C101 370 118 282 203 282C261 282 282 360 410 360C472 360 583 354 606 131Z" },
    "t3": { w: 577, d: "M307 -357C305 -357 304 -357 301 -357L291 -359C289 -359 287 -359 285 -359C161 -359 37 -276 37 -200C37 -153 65 -89 154 -84L161 -84C225 -84 256 -130 256 -177L256 -189C252 -242 216 -245 209 -248C202 -251 180 -248 180 -268L180 -274C183 -298 228 -310 240 -310C363 -310 374 -233 374 -199L374 -189C374 -82 289 -40 199 -36C184 -35 164 -27 164 -12C164 6 189 6 200 6C366 6 379 118 379 137C379 289 301 307 269 307C264 307 258 305 256 305C245 304 217 304 216 282L216 275C216 243 248 222 249 180C249 120 207 76 145 76C140 76 135 76 130 78C105 82 78 96 60 115C36 137 29 171 29 203C32 315 134 359 275 361L288 361C431 361 577 288 577 161L577 151C575 109 564 82 537 50C528 39 517 29 503 20L472 3L425 -10C418 -12 413 -12 410 -17C409 -20 409 -22 409 -24C409 -30 410 -36 415 -37C431 -42 446 -43 459 -50C517 -78 547 -115 547 -181C547 -314 367 -353 307 -357Z" },
    "t4": { w: 648, d: "M521 107L521 -202C521 -213 520 -226 504 -226C491 -226 484 -223 475 -213L338 -48C333 -40 325 -32 325 -14L325 107L131 107C246 9 477 -318 481 -336L482 -340C482 -353 472 -361 461 -361C448 -361 389 -359 363 -359C337 -359 272 -361 261 -361C248 -361 228 -357 228 -334C228 -156 86 45 43 105L35 117C35 117 35 118 35 118L33 120C30 127 29 132 29 137C29 151 40 161 58 161L325 161L325 252C325 291 294 302 268 302C245 302 235 315 235 330C235 344 240 360 262 360L569 360C583 360 598 350 598 330C598 310 580 301 566 301C552 301 521 292 521 246L521 161L626 161C641 161 648 151 648 134C648 117 642 107 626 107Z" },
    "t5": { w: 552, d: "M109 -85C109 -85 115 -166 117 -179C118 -190 125 -197 138 -197L144 -197C158 -194 226 -184 285 -184C485 -184 492 -300 492 -323C492 -341 488 -353 472 -353C454 -353 341 -340 295 -340C249 -340 125 -351 101 -354C75 -354 68 -341 66 -330L50 -10L50 -7C50 12 65 14 79 14C94 14 95 1 111 -14C125 -29 160 -62 209 -62C258 -62 357 -35 357 125C357 284 272 304 235 304C223 304 212 304 202 300C194 295 186 289 184 279C184 269 194 264 202 259C235 239 256 203 256 163C256 99 206 50 144 50C66 50 35 107 30 157C29 166 29 174 29 183C29 302 107 361 284 361C456 361 552 255 552 125C552 -6 445 -112 314 -112C230 -112 168 -98 122 -71C120 -69 117 -69 115 -69C109 -69 109 -75 109 -79Z" },
    "t6": { w: 596, d: "M439 -120C500 -120 554 -167 554 -229C554 -235 554 -239 553 -245C539 -337 426 -361 348 -361C239 -360 137 -307 85 -209C53 -148 29 -72 29 -4L29 1C30 68 42 143 73 200C132 307 203 359 324 359C389 359 461 348 513 307C563 266 596 202 596 137C596 24 490 -72 379 -72C333 -72 285 -55 248 -22C245 -19 242 -19 239 -19C230 -19 226 -30 226 -53C230 -320 315 -327 346 -327C374 -327 393 -320 393 -305C393 -285 366 -268 357 -251C350 -238 347 -223 347 -209C347 -187 354 -166 369 -150C379 -131 420 -120 439 -120ZM320 -3C366 -3 405 69 405 158C405 248 366 320 320 320C274 320 236 248 236 158C236 69 274 -3 320 -3Z" },
    "t8": { w: 599, d: "M481 -52C533 -85 567 -132 567 -204C567 -351 356 -373 317 -373C150 -373 36 -297 36 -176C36 -76 92 -23 161 16C86 52 29 99 29 190C29 315 158 373 301 373C445 373 599 311 599 117C599 30 549 -17 481 -52ZM406 -85C291 -125 168 -150 168 -240C168 -301 251 -331 314 -331C360 -331 482 -308 482 -207C482 -150 454 -112 406 -85ZM295 325C199 325 111 276 111 183C111 125 161 72 225 48C330 94 436 124 436 219C436 276 392 325 295 325Z" },
  };

  // "F♯" / oct 5 → { letter: 3, acc: 1, step: 38 }
  function parse(it) {
    const letter = LETTERS.indexOf(it.label[0]), acc = ACC[it.label.slice(1)];
    if (letter < 0 || acc === undefined) return null;
    return { letter, acc, step: it.oct * 7 + letter };
  }

  // Signature accidental per letter (C..B), from Scales.spell(...).acc of the key's major or natural-minor form
  function signature(sigAcc) {
    const sharps = SHARP_ORDER.filter(([l]) => sigAcc[l] === 1), flats = FLAT_ORDER.filter(([l]) => sigAcc[l] === -1);
    return sharps.length ? sharps.map(([letter, step]) => ({ letter, acc: 1, step })) : flats.map(([letter, step]) => ({ letter, acc: -1, step }));
  }

  // The accidental to print in front of each note (null for none). sigAcc null → no key signature (C major's).
  // barOf (rhythm drills): which bar a note starts in; an accidental already printed in the same bar isn't repeated.
  function accidentals(items, sigAcc, barOf = null) {
    const sig = sigAcc || [0, 0, 0, 0, 0, 0, 0], last = {};
    return items.map((it) => {
      const p = parse(it);
      if (!p) return null;
      const prev = last[p.step], bar = barOf ? barOf(it) : null;
      last[p.step] = { acc: p.acc, bar };
      if (barOf && prev && prev.bar === bar) return prev.acc === p.acc ? null : p.acc;
      if (p.acc !== sig[p.letter]) return p.acc;
      return prev !== undefined && prev.acc !== p.acc ? p.acc : null;
    });
  }

  // ---------- Written rhythm ----------
  // Lengths and places are counted in twelfths of a quarter note, so 16ths (3) and triplet 8ths (4) are both whole numbers.
  // v: the note's value (4 = quarter); t: it belongs to a triplet.
  const QUARTER = 12;
  const VALUE = { 3: { v: 16 }, 4: { v: 8, t: true }, 6: { v: 8 }, 8: { v: 4, t: true }, 9: { v: 8, dot: true }, 12: { v: 4 }, 18: { v: 4, dot: true }, 24: { v: 2 }, 36: { v: 2, dot: true }, 48: { v: 1 } };
  // A rhythm's metre: U = one beat (a quarter, or an 8th when unit is 8), B = one bar, g = what a beam joins and every bar
  // shows: a quarter, or three 8ths in 3/8 and 6/8
  const metre = ({ bar, unit = 4 }) => { const U = (QUARTER * 4) / unit; return { U, B: bar * U, g: unit === 8 && bar % 3 === 0 ? 18 : QUARTER }; };
  const twelfths = (beats, U) => Math.round(beats * U);
  const inBar = (p, B) => ((p % B) + B) % B; // a pickup's places are below 0

  // A note of length L starting at p in its bar → the lengths of the tied notes it's written as (usually one), or null
  // when it can't be written with these values. A note that starts off the group (g) and runs over it is split there, so
  // every group can be seen; plain syncopation (8th, quarter, 8th) is left whole.
  function noteLengths(p, L, g) {
    const three = g === 18, off = p % g, toNext = g - off;
    const join = (a, b) => { const x = noteLengths(p, a, g), y = x && noteLengths(p + a, b, g); return y ? [...x, ...y] : null; };
    if (off && L > toNext && !(!three && off === 6 && (L === 12 || L === 18))) return join(toNext, L - toNext);
    if (VALUE[L] && !(three && (L === 24 || VALUE[L].t))) return [L]; // four 8ths are a dotted quarter and an 8th there
    const whole = (three ? [36, 18, 12, 6] : [48, 36, 24, 12]).find((v) => v < L);
    return (three || !off) && whole ? join(whole, L - whole) : null;
  }

  // The rests that fill L from p (both within one bar of length B), or null
  function restLengths(p, L, B, g) {
    if (p === 0 && L === B) return [B]; // a whole bar's rest is a whole rest, whatever the bar
    const out = [];
    while (L > 0) {
      const off = p % g, room = Math.min(L, g - off);
      const v = g === 18 ? (!off && room >= 12 ? 12 : [6, 3].find((x) => x <= room && off % x === 0))
        : !off && L >= g ? [48, 24, 12].find((x) => x <= L && p % x === 0)
        : off % 3 || room % 3 ? [8, 4].find((x) => x === room) : [6, 3].find((x) => x <= room && off % x === 0);
      if (!v) return null;
      out.push(v); p += v; L -= v;
    }
    return out;
  }

  /**
   * A rhythm drill's notes as written notes and rests in order, or null when a length can't be written.
   * rhythm: { bar (beats per bar), total (beats), unit (the note that gets a beat: 4, or 8 for an 8th) }
   * → [{ i (the item; null for a rest), at, len, tie (tied to the next) }]
   */
  function notate(items, rhythm) {
    const { U, B, g } = metre(rhythm), els = [];
    let t = -twelfths(rhythm.pickup || 0, U); // a pickup is a short bar before the first one
    const fill = (from, to, i) => {
      for (let p = from; p < to;) {
        const end = Math.min(to, (Math.floor(p / B) + 1) * B), ls = i === null ? restLengths(inBar(p, B), end - p, B, g) : noteLengths(inBar(p, B), end - p, g);
        if (!ls) return false;
        for (const len of ls) { els.push({ i, at: p, len, tie: i !== null && p + len < to }); p += len; }
      }
      return true;
    };
    for (let i = 0; i < items.length; i++) {
      const at = twelfths(items[i].at, U), end = at + twelfths(items[i].beats, U);
      if (!fill(t, at, null) || !fill(at, end, i)) return null;
      t = end;
    }
    return fill(t, twelfths(rhythm.total, U), null) ? els : null;
  }

  // Neighbours in the same group of the bar that keep passes: the notes one beam joins, or a triplet
  function groups(els, keep, { B, g: G8 }) {
    const out = [];
    els.forEach((e, k) => {
      if (!keep(e)) return;
      const g = out[out.length - 1], beat = Math.floor(e.at / B) * 100 + Math.floor(inBar(e.at, B) / G8);
      if (g && g.end === k && g.beat === beat) { g.els.push(e); g.end = k + 1; } else out.push({ beat, els: [e], end: k + 1 });
    });
    return out.map((g) => g.els);
  }
  const beams = (els, m = metre({ bar: 4 })) => groups(els, (e) => e.i !== null && VALUE[e.len].v >= 8, m).filter((g) => g.length > 1);

  // Slurs: [first, last] item of each. A note marked slur is in the same bow as the one after it.
  function slurs(items) {
    const out = [];
    items.forEach((it, i) => {
      if (!it.slur || i + 1 >= items.length) return;
      const s = out[out.length - 1];
      if (s && s[1] === i) s[1] = i + 1; else out.push([i, i + 1]);
    });
    return out;
  }
  // The arc of one slur. at: [{ x, s }] for every note it covers, s = the step it has to stay outside of; dir: 1 above the
  // notes, -1 below. → { peak (its farthest step), draw(y) }
  function arc(at, dir) {
    const a = at[0], z = at[at.length - 1], w = z.x - a.x, on = (t) => a.s + (z.s - a.s) * t;
    // With its handles a third of the way in, the curve is h * 3t(1 - t) off the straight line between its ends
    const h = at.slice(1, -1).reduce((m, p) => { const t = (p.x - a.x) / w; return Math.max(m, (dir * (p.s - on(t))) / (3 * t * (1 - t))); }, Math.min(5, 1.4 + w / 40));
    const side = (y, k, from, to) => `C${num(from ? a.x + (2 * w) / 3 : a.x + w / 3)} ${num(y(on(from ? 2 / 3 : 1 / 3) + dir * k))} ${num(from ? a.x + w / 3 : a.x + (2 * w) / 3)} ${num(y(on(from ? 1 / 3 : 2 / 3) + dir * k))} ${num(to.x)} ${num(y(to.s))}`;
    const peak = [0.25, 0.5, 0.75].map((t) => on(t) + dir * h * 3 * t * (1 - t)).reduce((m, s) => (dir * s > dir * m ? s : m));
    return { peak, draw: (y) => `<path class="ti slur" d="M${num(a.x)} ${num(y(a.s))}${side(y, h, 0, z)}${side(y, h - 0.7, 1, a)}Z"/>` };
  }

  const S = 10, K = S / 360, COL = 30, X0 = 22, HEAD_W = G.head.w * K;
  const ZOOM = 1.6; // drawn larger than the viewBox so it reads from the music stand
  const num = (v) => +v.toFixed(2);
  const glyph = (g, x, y, cls = "") => `<path${cls ? ` class="${cls}"` : ""} transform="translate(${num(x)} ${num(y)}) scale(${num(K)})" d="${G[g].d}"/>`;

  // Sheet music for a rhythm drill. Heights are in steps (half a staff space) until they're drawn, up is more.
  const STEM = 7, BEAM = 1, BEAM_GAP = 1.5, MIDDLE = 34;
  const REST_AT = { 1: 36, 2: 34, 4: 34, 8: 34, 16: 34 }; // the line each rest is drawn from (a whole rest hangs from the 4th)
  const HEAD_OF = { 1: "whole", 2: "half" };
  // How much room a note takes: longer notes take more, but not in proportion, as in print
  const room = (len) => 20 + 7 * Math.log2(len / 3);

  function renderRhythm(items, els, opts) {
    const M = metre(opts.rhythm), B = M.B, ps = items.map(parse), accs = accidentals(items, opts.sigAcc || null, (it) => Math.floor(twelfths(it.at, M.U) / B));
    // Across: each written note and rest gets its x; bar lines go in front of the first one in a bar
    const bars = [], seen = new Set(), inBeam = new Set(beams(els, M).flat());
    let x = 14;
    for (const e of els) {
      const first = e.i !== null && !seen.has(e.i), whole = e.i === null && e.at % B === 0 && e.len === B;
      if (e !== els[0] && e.at % B === 0) { bars.push(x + 1); x += 13; }
      e.first = first; e.V = whole ? { v: 1 } : VALUE[e.len];
      e.x0 = x;
      if (first) { seen.add(e.i); if (ps[e.i] && accs[e.i] !== null) x += G[accs[e.i]].w * K + 1; }
      e.x = x; e.w = G[HEAD_OF[e.V.v] || "head"].w * K; e.step = e.i !== null && ps[e.i] ? ps[e.i].step : null;
      const flag = e.step !== null && e.step < MIDDLE && e.V.v >= 8 && !inBeam.has(e); // stem up: its flag hangs to the right
      x += room(e.len) + (e.V.dot ? 3 : 0) + (flag ? 6 : 0);
      e.x1 = x;
    }
    const W = x + 6;

    // Up and down: stems, and the beams that join them
    const notes = els.filter((e) => e.step !== null), stemmed = notes.filter((e) => e.V.v > 1);
    const away = (g) => (g.reduce((b, e) => (Math.abs(e.step - MIDDLE) > Math.abs(b - MIDDLE) ? e.step : b), g[0].step) >= MIDDLE ? -1 : 1);
    const stemX = (e) => (e.dir > 0 ? e.x + e.w - 0.6 : e.x + 0.6);
    for (const e of notes) e.dir = away([e]);
    for (const e of stemmed) e.tip = e.dir > 0 ? Math.max(e.step + STEM, MIDDLE) : Math.min(e.step - STEM, MIDDLE);
    const joined = beams(els, M).filter((g) => g.every((e) => e.step !== null));
    for (const g of joined) {
      const dir = away(g), a = g[0], z = g[g.length - 1];
      for (const e of g) { e.dir = dir; e.beam = g; }
      const slope = Math.max(-2, Math.min(2, z.step - a.step)) / (stemX(z) - stemX(a)), line = (e) => slope * (stemX(e) - stemX(a));
      // Close enough to read, far enough that the shortest stem still has room for its beams, and never short of the middle line
      const up = Math.max(...g.map((e) => Math.max(dir * (e.step - line(e)) + STEM - (g.length > 2 ? 0.5 : 1), dir * (MIDDLE - line(e)))));
      for (const e of g) e.tip = dir * up + line(e);
    }
    const trips = groups(els, (e) => e.V.t, M), heights = notes.flatMap((e) => [e.step + 2, e.step - 2, ...(e.tip === undefined ? [] : [e.tip + 1, e.tip - 1])]);
    for (const g of trips) {
      const own = g.filter((e) => e.step !== null), dir = own.length ? own[0].dir : 1;
      g.dir = dir; g.at = dir > 0 ? Math.max(TOP, ...own.map((e) => (e.tip === undefined ? e.step : Math.max(e.tip, e.step)))) + 2 : Math.min(BOTTOM, ...own.map((e) => (e.tip === undefined ? e.step : Math.min(e.tip, e.step)))) - 2;
      heights.push(g.at + 3 * dir);
    }
    // A slur goes on the side of the noteheads, or above when the stems go both ways
    const arcs = slurs(items).map(([i, j]) => {
      const own = notes.filter((e) => e.i >= i && e.i <= j), dir = own.every((e) => e.dir > 0) ? -1 : 1;
      if (own.length < 2) return null;
      const at = own.map((e) => (e.dir === dir && e.tip !== undefined ? { x: stemX(e), s: e.tip + dir } : { x: e.x + e.w / 2, s: e.step + dir * (e.first && e.i > i && accs[e.i] !== null ? 2.8 : 1.8) }));
      return arc(at, dir);
    }).filter(Boolean);
    heights.push(...arcs.map((a) => a.peak));

    return frame(heights, W, opts, (y) => {
      const line = (cls, x1, s1, x2, s2) => `<line class="${cls}" x1="${num(x1)}" x2="${num(x2)}" y1="${num(y(s1))}" y2="${num(y(s2))}"/>`;
      const by = items.map(() => ""), rest = [];
      for (const e of els) {
        if (e.i === null) { // a rest; a whole bar's sits in the middle of it
          const g = `r${e.V.v}`, mid = e.len === B && e.V.v === 1 ? (room(e.len) - G[g].w * K) / 2 : 0;
          rest.push(`<g class="rs">${glyph(g, e.x + mid, y(REST_AT[e.V.v]))}</g>`);
          continue;
        }
        let g = `<rect class="col" x="${num(e.x0 - 4)}" y="0" width="${num(e.x1 - e.x0)}" height="${y(null)}" rx="4"/>`;
        if (e.step === null) { by[e.i] += g; continue; }
        for (let s = BOTTOM - 2; s >= e.step; s -= 2) g += line("ll", e.x - 4, s, e.x + e.w + 4, s);
        for (let s = TOP + 2; s <= e.step; s += 2) g += line("ll", e.x - 4, s, e.x + e.w + 4, s);
        if (e.first && accs[e.i] !== null) g += glyph(accs[e.i], e.x - G[accs[e.i]].w * K - 2, y(e.step));
        if (e.tip !== undefined) g += line("st", stemX(e), e.step + e.dir * 0.4, stemX(e), e.tip);
        g += glyph(HEAD_OF[e.V.v] || "head", e.x, y(e.step));
        if (e.V.v >= 8 && !e.beam) g += glyph(`f${e.V.v}${e.dir > 0 ? "u" : "d"}`, stemX(e) - 0.6, y(e.tip));
        if (e.V.dot) g += glyph("dot", e.x + e.w + 3, y(e.step % 2 ? e.step : e.step + 1)); // in the space, never on a line
        if (e.tie) {
          const n = els[els.indexOf(e) + 1], a = e.x + e.w - 2, z = n.x + 2, m = (a + z) / 2, s = e.step - e.dir * 1.6, c = s - e.dir * 2.2;
          g += `<path class="ti" d="M${num(a)} ${num(y(s))}Q${num(m)} ${num(y(c))} ${num(z)} ${num(y(s))}Q${num(m)} ${num(y(c + e.dir * 0.5))} ${num(a)} ${num(y(s))}Z"/>`;
        }
        by[e.i] += g;
      }
      // Beams: one through the whole group, a second one where 16ths are next to each other, a stub for a 16th alone
      const beam = (xa, sa, xz, sz, d) => `<path class="bm" d="M${num(xa)} ${num(y(sa))}L${num(xz)} ${num(y(sz))}L${num(xz)} ${num(y(sz - d))}L${num(xa)} ${num(y(sa - d))}Z"/>`;
      let over = "";
      for (const g of joined) {
        const d = g[0].dir * BEAM, a = g[0], z = g[g.length - 1], k = (z.tip - a.tip) / (stemX(z) - stemX(a)), in2 = g[0].dir * BEAM_GAP;
        over += beam(stemX(a) - 0.6, a.tip, stemX(z) + 0.6, z.tip, d);
        g.forEach((e, n) => {
          if (e.V.v !== 16) return;
          const next = g[n + 1], prev = g[n - 1];
          if (next && next.V.v === 16) over += beam(stemX(e) - 0.6, e.tip - in2, stemX(next) + 0.6, next.tip - in2, d);
          else if (!(prev && prev.V.v === 16)) { const to = prev ? -7 : 7; over += beam(stemX(e), e.tip - in2, stemX(e) + to, e.tip + k * to - in2, d); }
        });
      }
      for (const g of trips) {
        const a = g[0].x - 1, z = g[g.length - 1].x + g[g.length - 1].w + 1, m = (a + z) / 2, one = g.length > 1 && g.every((e) => e.beam && e.beam === g[0].beam);
        if (!one) over += line("tb", a, g.at, m - 5, g.at) + line("tb", m + 5, g.at, z, g.at) + line("tb", a, g.at, a, g.at - g.dir) + line("tb", z, g.at, z, g.at - g.dir);
        over += `<text class="tp" x="${num(m)}" y="${num(y(g.at) + 3.4)}" text-anchor="middle">3</text>`;
      }
      over += arcs.map((a) => a.draw(y)).join("");
      const barLines = bars.map((b) => line("bl", b, TOP, b, BOTTOM)).join("") + line("bl", W - 4.5, TOP, W - 4.5, BOTTOM) + line("bl end", W - 1.5, TOP, W - 1.5, BOTTOM);
      return `${barLines}${rest.join("")}${by.map((g, i) => `<g class="sn" data-i="${i}">${g}</g>`).join("")}${over}`;
    }, (i) => { const e = els.find((n) => n.i === i); return e.x + e.w / 2; }, "The drill's notes and rhythm as sheet music");
  }

  // The staff around the notes. heights: every step that has to fit; draw(y): the notes, with y(step) in the viewBox (y(null): its height)
  function frame(heights, W, opts, draw, centre, label) {
    const hi = Math.max(41, ...heights), lo = Math.min(26, ...heights), H = num((hi - lo) * S / 2 + 8);
    const y = (step) => (step === null ? H : 4 + (hi - step) * S / 2);
    const lines = (w) => [BOTTOM, 32, 34, 36, TOP].map((s) => `<line class="sl" x1="0" x2="${num(w)}" y1="${y(s)}" y2="${y(s)}"/>`).join("");
    const sig = opts.sigAcc ? signature(opts.sigAcc) : [], bar = opts.rhythm && G[`t${opts.rhythm.bar}`] ? opts.rhythm.bar : null;
    const kw = 40 + sig.length * 9 + 4, tx = kw + (sig.length ? 2 : -4), hw = bar ? tx + 20 : kw;
    const time = bar ? glyph(`t${bar}`, tx, y(36)) + glyph(`t${opts.rhythm.unit || 4}`, tx, y(32)) : "";
    const head = `<svg class="sh" viewBox="0 0 ${hw} ${H}" width="${hw * ZOOM}" height="${H * ZOOM}" aria-hidden="true">${lines(hw)}${glyph("clef", 6, y(32))}${sig.map((a, i) => glyph(a.acc, 40 + i * 9, y(a.step))).join("")}${time}</svg>`;
    const body = `<svg class="sb" viewBox="0 0 ${num(W)} ${H}" width="${num(W * ZOOM)}" height="${H * ZOOM}" role="img" aria-label="${label}">${lines(W)}${draw(y)}</svg>`;
    return { head, body, x: (i) => centre(i) * ZOOM, width: W * ZOOM, height: H * ZOOM };
  }

  // { head: clef, key and time signature SVG, body: notes SVG, x: centre of note i in the body, width, height } (sizes in CSS px)
  // opts: sigAcc (the key signature); rhythm ({ bar, total, unit, pickup }, for notes with at and beats): written out as sheet music
  function render(items, opts = {}) {
    const els = opts.rhythm ? notate(items, opts.rhythm) : null;
    if (els) return renderRhythm(items, els, opts);
    const ps = items.map(parse), accs = accidentals(items, opts.sigAcc || null);
    const arcs = slurs(items).filter(([i, j]) => ps.slice(i, j + 1).every(Boolean)).map(([i, j]) => arc(ps.slice(i, j + 1).map((p, k) => ({ x: X0 + (i + k) * COL + HEAD_W / 2, s: p.step + (k && accs[i + k] !== null ? 2.8 : 1.8) })), 1));
    return frame([...ps.filter(Boolean).flatMap((p) => [p.step + 2, p.step - 2]), ...arcs.map((a) => a.peak)], X0 + items.length * COL + 8, { sigAcc: opts.sigAcc }, (y) => items.map((it, i) => {
      const p = ps[i], hx = X0 + i * COL;
      let g = `<rect class="col" x="${hx - COL / 2 + HEAD_W / 2}" y="0" width="${COL}" height="${y(null)}" rx="4"/>`;
      if (!p) return `<g class="sn" data-i="${i}">${g}</g>`;
      for (let s = BOTTOM - 2; s >= p.step; s -= 2) g += `<line class="ll" x1="${num(hx - 4)}" x2="${num(hx + HEAD_W + 4)}" y1="${y(s)}" y2="${y(s)}"/>`;
      for (let s = TOP + 2; s <= p.step; s += 2) g += `<line class="ll" x1="${num(hx - 4)}" x2="${num(hx + HEAD_W + 4)}" y1="${y(s)}" y2="${y(s)}"/>`;
      if (accs[i] !== null) g += glyph(accs[i], hx - G[accs[i]].w * K - 2, y(p.step));
      g += glyph("head", hx, y(p.step));
      return `<g class="sn" data-i="${i}">${g}</g>`;
    }).join("") + arcs.map((a) => a.draw(y)).join(""), (i) => X0 + i * COL + HEAD_W / 2, "The drill's notes on a treble staff");
  }

  const api = { parse, signature, accidentals, notate, beams, metre, slurs, render };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Staff = api;
})(typeof window !== "undefined" ? window : globalThis);
