/**
 * Per-voice artwork palettes for the voice tile (components/ui/flow-tile.tsx).
 *
 * These are deliberately outside the design-token block — the recorded
 * exception to it: they are artwork, not UI colour, and never change with
 * theme. Each is the 8×8 pixel image behind an ElevenLabs marketing voice
 * tile, decoded to its 64 row-major `#rrggbb` colours. See
 * docs/plans/2026-09-02-dashboard-component-wave-design.md.
 */
import type { Palette8 } from './flow-tile';

export interface VoicePalette {
  name: string;
  source: string;
  colors: Palette8;
}

const SOURCE = 'ElevenLabs marketing site voice tile, 8×8 inline PNG, decoded 2026-09-02';

/** 8 colours per line, one line per pixel row of the source image. */
function rows(...lines: string[]): Palette8 {
  return lines.join(' ').split(' ');
}

export const VOICE_PALETTES: Record<string, VoicePalette> = {
  'husky-storyteller': {
    name: 'James — Husky Storyteller',
    source: SOURCE,
    colors: rows(
      '#fecb9e #fec899 #fea97c #f88a60 #e97850 #ed6f45 #fc7d4f #f99265',
      '#fed0a1 #ffc291 #fea071 #fa9264 #f58c60 #f88759 #fc8f5e #c24020',
      '#ffc18f #fea06f #ff9d69 #ffbd80 #ffc889 #ffcd94 #ffd29e #d58961',
      '#f9895b #d24d25 #ed7d4e #ffab6f #fec07b #fecf8f #ffd49f #f39c6b',
      '#e96339 #a92e13 #c1370e #f26530 #ff7c3e #ff9859 #feab71 #fa9460',
      '#d2552b #af340e #bd401c #e85723 #ff6427 #fc6b30 #f9804a #feaa78',
      '#eb9566 #db7c4f #cb4410 #e25826 #ee5b2a #e44c1e #f6794c #ff9362',
      '#f6b081 #ffc58f #f1985b #eb7d4b #d14927 #cd4325 #fe7746 #ff6e3d',
    ),
  },
  'mark-natural-conversations': {
    name: 'Mark — Natural Conversations',
    source: SOURCE,
    colors: rows(
      '#ed9482 #e9b3b1 #892600 #673229 #50231d #1b0f0e #0b0809 #100a0a',
      '#eeb2b1 #ecaeae #942600 #67312b #5d2a23 #2c1614 #040809 #0c0809',
      '#efdef5 #e99796 #8d2200 #512825 #4c211b #48201b #2d1513 #150c0c',
      '#e5cff0 #dc7162 #8e3219 #6b3129 #4b201c #351716 #351817 #2c1515',
      '#dfafd0 #c45734 #762f28 #76342a #5c2a25 #33191a #291516 #291415',
      '#cf9fc8 #a94000 #61292b #6b3432 #5c2f2d #311715 #261111 #1e0d0c',
      '#b6a7ed #ac564b #662a28 #a05a59 #93483f #3f160e #230f0e #130a0b',
      '#b7aaf4 #ca7169 #805063 #c57f8f #b1503a #471913 #1a0e0d #0f0a0d',
    ),
  },
  'hope-social-media': {
    name: 'Hope — Social Media',
    source: SOURCE,
    colors: rows(
      '#e1dccf #f5dc94 #ffd075 #ffda84 #fedf84 #ffd585 #ffc686 #ffc07d',
      '#d0e1b6 #f2d698 #f5dba3 #fae195 #ffde84 #ffce7f #ebc081 #e4be83',
      '#fde0bf #e6e6e9 #bce7dc #b3dda9 #bbd585 #aecd78 #80c876 #74c278',
      '#fff1f9 #f8e5da #bfd1ac #85cd98 #6cc98a #63c481 #68c682 #71d094',
      '#f2d4c4 #ffc28c #ccc188 #8bc28c #71bc89 #6dbd8f #76cfa8 #a1efdb',
      '#b3afb5 #cbb178 #afb57c #7ab475 #66b782 #72cdae #a0ecde #adf7f3',
      '#8ba9f1 #81a8a5 #79ad75 #6cb891 #87d6c2 #acede3 #b4f7f2 #82e4d9',
      '#8cafff #99b7f7 #9fc7dd #b3e0e9 #d3f6fb #d9ffff #9befe7 #75ddd3',
    ),
  },
  'jessica-anne-bogart-eloquent-villain': {
    name: 'Jessica Anne Bogart — Eloquent Villain',
    source: SOURCE,
    colors: rows(
      '#a390de #927dd8 #b781cc #c787d9 #e699ed #ffa4f6 #d59dff #9cbaff',
      '#b7a0df #987fd6 #c186c2 #b17ccb #d08dde #ffabe7 #f3a7ed #9ebdfe',
      '#e7c0e1 #d799cf #df97c3 #b692db #bfb4ed #dcd1f5 #f2beee #d2b3f6',
      '#ffd1d9 #ffb8c7 #e9a4d9 #c8b7fd #bbcaff #b0d2ff #aec9ff #c6aefe',
      '#f0c8da #ffc6ca #f9b1e6 #d5aefe #ad99f2 #9a9ef5 #91b3ff #a4abfe',
      '#d2b6e5 #ffc9cb #fdaddc #cc93dc #8e73ce #867adb #7f9afb #a8a1ff',
      '#b9a0eb #f7c0c6 #f3a1be #b081c8 #8b70cc #8073d2 #9399fa #b292ff',
      '#b295e9 #e8bfd4 #eaaab9 #a87bd2 #9872d5 #827ed8 #aaa2fe #aa8eff',
    ),
  },
  'christopher-smooth-deep-engaging': {
    name: 'Christopher — Smooth, Deep and Engaging',
    source: SOURCE,
    colors: rows(
      '#619582 #437260 #214844 #335a53 #3b6259 #44665e #6c877c #859f92',
      '#30534a #153f38 #154940 #295b50 #315e53 #315850 #47685e #678378',
      '#678f7f #567f6d #729484 #749988 #63907c #588c75 #528d72 #4b846c',
      '#649885 #5d8171 #759385 #6d8f7f #55816e #4a8068 #4b896c #5e9e80',
      '#5f9281 #345b50 #275648 #255a49 #2b6550 #458167 #529073 #5d997e',
      '#568878 #47705f #3f6a58 #58826e #709a84 #7ea690 #719985 #53826f',
      '#113630 #335146 #5e7b6d #758e82 #738a80 #6e857a #465e56 #123a32',
      '#080906 #051013 #283a38 #243837 #001f1f #001515 #001c18 #0f2723',
    ),
  },
  'nassim-corporate-narrator': {
    name: 'Nassim — Corporate Narrator',
    source: SOURCE,
    colors: rows(
      '#feebd8 #ffd9a3 #f3d3a0 #c7b272 #c59b4c #96914c #6ba35e #9ace85',
      '#fec89c #ffc780 #fbc279 #ebb060 #e49e4c #958d49 #337e47 #5f9453',
      '#fd9c40 #feb652 #feb04c #ffab4c #ef9f4b #8c8b48 #41824b #4a8349',
      '#fb8f42 #ffab4f #ffa952 #f5a14f #c2994b #89a85d #83b067 #849c58',
      '#e88545 #fea963 #f2a864 #c79753 #878542 #748b48 #748043 #7e6835',
      '#e3955e #e6bc95 #baa883 #798158 #48582a #4e451a #6c3a1a #7e361b',
      '#9a7853 #949d90 #63877a #325541 #2f2814 #613218 #964422 #8b3a1e',
      '#61604a #2d504e #143b3d #12211b #432813 #934b22 #a65227 #893a1d',
    ),
  },
};
