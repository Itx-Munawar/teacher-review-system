/** Fired by buttons outside the chat widget (bottom nav, home hero) to open it. */
export const OPEN_CHAT_EVENT = 'trs:open-chat';

export const openChat = () => {
    window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT));
};

/* ---- the cat's mood, shared with the "Ask Mano" bottom-nav tab ----
   The chat widget publishes its mood here; the tab icon (rendered by
   BottomNav through iconNode) subscribes. No portals, no DOM hacks. */
export type ChatTabMood = 'idle' | 'thinking' | 'happy';
let tabMood: ChatTabMood = 'idle';
const moodListeners = new Set<() => void>();

export const setChatTabMood = (mood: ChatTabMood) => {
    if (mood === tabMood) return;
    tabMood = mood;
    moodListeners.forEach((fn) => fn());
};
export const getChatTabMood = () => tabMood;
export const subscribeChatTabMood = (fn: () => void) => {
    moodListeners.add(fn);
    return () => { moodListeners.delete(fn); };
};
