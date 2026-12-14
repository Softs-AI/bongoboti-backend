export const isBengaliText = (text: string) => {
  const bengaliRegex = /[\u0980-\u09FF]/; // Unicode range for Bengali script
  return bengaliRegex.test(text);
};

export function convertBanglaToEnglishNumber(banglaNumber: string) {
  const banglaDigits = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
  const englishDigits = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

  return banglaNumber
    .split("")
    .map((char) => {
      const index = banglaDigits.indexOf(char);
      return index !== -1 ? englishDigits[index] : char;
    })
    .join("");
}
