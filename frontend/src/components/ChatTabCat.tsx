import React, { useSyncExternalStore } from 'react';
import ChatCat from './ChatCat';
import { getChatTabMood, subscribeChatTabMood } from '../utils/chatEvents';

/** The chat cat as the "Ask Mano" bottom-nav icon. Mood comes from the chat widget. */
const ChatTabCat: React.FC = () => {
    const mood = useSyncExternalStore(subscribeChatTabMood, getChatTabMood, getChatTabMood);
    return <ChatCat size={27} mood={mood} className="chat-cat-tab" />;
};

export default ChatTabCat;
