// WebGL refuses some draws without a word to the game, and then nothing of them is in the picture, though the same draw works outside a browser.
// Only the browser's console says so. refused() makes one line of such a message, and nothing of any other: tips about speed aren't errors.
export const refused = text => /GL_INVALID_|GL_OUT_OF_MEMORY|WebGL: (INVALID_|CONTEXT_LOST|too many errors)/.test(text) ? text.replace(/\[\.WebGL-[^\]]*\]\s*/g, "").replace(/0x[0-9a-f]{6,}/gi, "0x..").trim().replace(/\.$/, "").slice(0, 200) : "";
// What the usual ones mean.
export const means = text => /feedback loop/i.test(text) ? " A shader reads a picture that is just being drawn into. Draw into one picture and hand it on into a second one that the shaders read." : "";
