/** The model's JSON, also when it is wrapped in a code block. */
export const readJson = (text: string): any => {
  try {
    return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) ?? {};
  } catch {
    return {};
  }
};
