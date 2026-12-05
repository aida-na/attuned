// One mood palette, shared by both demos (and reusable anywhere else, e.g. slides).
//
// Each mood has four colors, as [hue 0-360, saturation 0-1, lightness 0-1]:
//   0  ground   the darkest tone, the background
//   1  key      the mood's main color (the painting tints its light with this hue)
//   2  accent
//   3  accent (lightest)
//
// As hex, in that order:
//   neutral   mauve         #18121c  #894d7f  #4a3c5d  #a4657a
//   smile     warm apricot  #211512  #cf8c59  #9f4e41  #d8bb79
//   sad       dusky blue    #0c0e17  #3e5079  #302d4d  #517590
//   angry     ember red     #15090a  #962c2f  #773322  #602433
//   surprise  lavender      #1c1523  #a572ca  #a64ea6  #9084cd

export const PALETTE = {
  neutral:  [[275, 0.22, 0.09], [310, 0.28, 0.42], [265, 0.22, 0.30], [340, 0.26, 0.52]],
  smile:    [[12, 0.30, 0.10], [26, 0.55, 0.58], [8, 0.42, 0.44], [42, 0.55, 0.66]],
  sad:      [[230, 0.30, 0.07], [222, 0.32, 0.36], [245, 0.26, 0.24], [205, 0.28, 0.44]],
  angry:    [[355, 0.40, 0.06], [358, 0.55, 0.38], [12, 0.55, 0.30], [345, 0.45, 0.26]],
  surprise: [[270, 0.25, 0.11], [275, 0.45, 0.62], [300, 0.36, 0.48], [250, 0.42, 0.66]],
};

export const KEY = 1;
export const moodHue = (mood) => (PALETTE[mood] ?? PALETTE.neutral)[KEY][0];
