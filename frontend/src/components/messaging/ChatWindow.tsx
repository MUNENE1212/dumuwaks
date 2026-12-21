import React, { useEffect, useRef, useState } from 'react';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import {
  fetchMessages,
  sendMessage,
  markAsRead,
  addReaction,
  deleteMessage,
} from '@/store/slices/messagingSlice';
import MessageBubble from './MessageBubble';
import MessageInput from './MessageInput';
import TypingIndicator from './TypingIndicator';
import { Conversation } from '@/types';
import socketService from '@/services/socket';
import ReportPerson from '@/components/reports/ReportPerson';

interface ChatWindowProps {
  conversation: Conversation | null;
}

const ChatWindow: React.FC<ChatWindowProps> = ({ conversation }) => {
  const dispatch = useAppDispatch();
  const { messages, isLoadingMessages, isSending, pagination } = useAppSelector(
    (state) => state.messaging
  );
  const { user } = useAppSelector((state) => state.auth);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const [typingUsers, setTypingUsers] = useState<{ userId: string; userName: string }[]>([]);

  useEffect(() => {
    if (conversation) {
      // Fetch messages for this conversation
      dispatch(fetchMessages({ conversationId: conversation._id, page: 1 }));

      // Mark messages as read
      dispatch(markAsRead(conversation._id));

      // Join the conversation room for real-time updates
      socketService.joinConversation(conversation._id);
    }

    return () => {
      // Leave the conversation room when unmounting
      if (conversation) {
        socketService.leaveConversation(conversation._id);
      }
    };
  }, [conversation, dispatch]);

  // Set up typing indicator listeners
  useEffect(() => {
    const handleTypingStart = (data: { conversationId: string; userId: string; userName: string }) => {
      if (conversation && data.conversationId === conversation._id && data.userId !== user?._id) {
        setTypingUsers(prev => {
          if (!prev.find(u => u.userId === data.userId)) {
            return [...prev, { userId: data.userId, userName: data.userName }];
          }
          return prev;
        });
      }
    };

    const handleTypingStop = (data: { conversationId: string; userId: string }) => {
      if (conversation && data.conversationId === conversation._id) {
        setTypingUsers(prev => prev.filter(u => u.userId !== data.userId));
      }
    };

    socketService.onTypingStart(handleTypingStart);
    socketService.onTypingStop(handleTypingStop);

    return () => {
      socketService.off('typing:start', handleTypingStart);
      socketService.off('typing:stop', handleTypingStop);
    };
  }, [conversation, user?._id]);

  useEffect(() => {
    // Scroll to bottom when new messages arrive
    scrollToBottom();
  }, [messages]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleSendMessage = async (data: { text?: string; type: 'text' | 'audio' | 'image' | 'location'; audioBlob?: Blob; duration?: number }) => {
    if (!conversation) return;

    if (data.type === 'audio' && data.audioBlob) {
      // Handle voice note upload
      // In a real implementation, you would upload to Cloudinary first
      // For now, we'll create a local URL
      const audioUrl = URL.createObjectURL(data.audioBlob);

      await dispatch(
        sendMessage({
          conversation: conversation._id,
          type: 'audio',
          text: 'Voice message',
          media: {
            type: 'audio',
            url: audioUrl,
            duration: data.duration,
          },
        })
      );
    } else if (data.text) {
      const result = await dispatch(
        sendMessage({
          conversation: conversation._id,
          type: data.type,
          text: data.text,
        })
      );
      if (sendMessage.rejected.match(result)) return false; // the slice shows why; the draft stays
    }

    scrollToBottom();
    return true;
  };

  /** The one other person in a two-person chat, to report. */
  const other = (() => {
    if (!conversation || conversation.type === 'group' || !user) return null;
    const people: { _id: string; firstName?: string }[] = [];
    conversation.participants.forEach((p) => {
      const u = typeof p.user === 'string' ? { _id: p.user } : p.user ? { _id: p.user._id, firstName: p.user.firstName } : null;
      if (u && String(u._id) !== String(user._id)) people.push(u);
    });
    return people.length === 1 ? people[0] : null;
  })();
  const bookingId = typeof conversation?.booking === 'string' ? conversation.booking : conversation?.booking?._id;

  const handleReact = (messageId: string, emoji: string) => {
    dispatch(addReaction({ messageId, emoji }));
  };

  const handleDeleteMessage = (messageId: string, forEveryone: boolean = false) => {
    dispatch(deleteMessage({ messageId, forEveryone }));
  };

  const getOtherParticipantName = (): string => {
    if (!conversation) return '';

    if (conversation.name) return conversation.name;

    if (conversation.type === 'booking') {
      const bookingId = typeof conversation.booking === 'string'
        ? conversation.booking
        : conversation.booking?._id || '';
      return `Booking #${bookingId.slice(-6)}`;
    }

    // For direct conversations, would show other participant's name
    // This requires populated participant data
    return 'Conversation';
  };

  const loadMoreMessages = () => {
    if (conversation && pagination.hasMore && !isLoadingMessages) {
      dispatch(
        fetchMessages({
          conversationId: conversation._id,
          page: pagination.currentPage + 1,
        })
      );
    }
  };

  if (!conversation) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-surface-100 text-ink-muted p-4">
        <svg className="w-16 h-16 md:w-24 md:h-24 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.5}
            d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"
          />
        </svg>
        <h3 className="text-lg md:text-xl font-semibold mb-2 text-ink-muted">Select a conversation</h3>
        <p className="text-center text-sm md:text-base">Choose a conversation from the list to start messaging</p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-surface-200 h-full">
      {/* Header */}
      <div className="p-3 md:p-4 border-b border-line bg-surface-200 shadow-sm flex-shrink-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            {/* Conversation Avatar/Icon */}
            <div className="w-10 h-10 bg-primary text-on-lumen rounded-full flex items-center justify-center font-semibold">
              {conversation.type === 'booking' ? (
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M9 2a1 1 0 000 2h2a1 1 0 100-2H9z"/>
                  <path fillRule="evenodd" d="M4 5a2 2 0 012-2 3 3 0 003 3h2a3 3 0 003-3 2 2 0 012 2v11a2 2 0 01-2 2H6a2 2 0 01-2-2V5zm3 4a1 1 0 000 2h.01a1 1 0 100-2H7zm3 0a1 1 0 000 2h3a1 1 0 100-2h-3zm-3 4a1 1 0 100 2h.01a1 1 0 100-2H7zm3 0a1 1 0 100 2h3a1 1 0 100-2h-3z" clipRule="evenodd"/>
                </svg>
              ) : (
                getOtherParticipantName()[0]
              )}
            </div>

            {/* Conversation Info */}
            <div className="min-w-0">
              <h2 className="font-semibold text-sm md:text-base text-ink truncate">{getOtherParticipantName()}</h2>
              <div className="flex items-center gap-2 flex-wrap">
                {conversation.type === 'booking' && (
                  <span className="text-xs bg-blue-900 text-blue-300 px-2 py-0.5 rounded-full">
                    Booking
                  </span>
                )}
                {conversation.type === 'support' && (
                  <span className="text-xs bg-purple-900 text-purple-300 px-2 py-0.5 rounded-full">
                    Support
                  </span>
                )}
                <span className="text-xs text-ink-muted">
                  {conversation.participants.length} participant{conversation.participants.length !== 1 ? 's' : ''}
                </span>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-1 md:gap-2">
            {other && user && ['customer', 'technician', 'corporate'].includes(user.role) && (
              <ReportPerson targetUser={String(other._id)} name={other.firstName || 'this person'} conversation={conversation._id} booking={bookingId} />
            )}
          </div>
        </div>
      </div>

      {/* Messages Container */}
      <div
        ref={messagesContainerRef}
        className="flex-1 overflow-y-auto p-3 md:p-4 bg-surface-100"
      >
        {/* Load More Button */}
        {pagination.hasMore && !isLoadingMessages && (
          <div className="text-center mb-4">
            <button
              onClick={loadMoreMessages}
              className="px-4 py-2 text-sm bg-surface-200 text-ink-muted border border-line-strong rounded-lg hover:bg-surface-300 transition-colors"
            >
              Load older messages
            </button>
          </div>
        )}

        {/* Loading Indicator */}
        {isLoadingMessages && pagination.currentPage === 1 && (
          <div className="flex items-center justify-center h-full">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
          </div>
        )}

        {/* Messages */}
        {!isLoadingMessages && messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-ink-muted">
            <svg className="w-12 h-12 md:w-16 md:h-16 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"/>
            </svg>
            <p className="text-sm md:text-base">No messages yet</p>
            <p className="text-xs md:text-sm mt-1">Send a message to start the conversation</p>
          </div>
        ) : (
          <>
            {messages.map((message, index) => {
              const isOwn = typeof message.sender === 'object'
                ? message.sender._id === user?._id
                : message.sender === user?._id;

              const showAvatar = index === 0 ||
                (typeof messages[index - 1].sender === 'object' && typeof message.sender === 'object'
                  ? (messages[index - 1].sender as any)._id !== (message.sender as any)._id
                  : messages[index - 1].sender !== message.sender);

              return (
                <MessageBubble
                  key={message._id}
                  message={message}
                  isOwn={isOwn}
                  showAvatar={showAvatar}
                  onReact={(emoji) => handleReact(message._id, emoji)}
                  onDelete={() => handleDeleteMessage(message._id, false)}
                />
              );
            })}
            <div ref={messagesEndRef} />
          </>
        )}
      </div>

      {/* Typing Indicator */}
      {typingUsers.length > 0 && (
        <TypingIndicator userName={typingUsers[0].userName} />
      )}

      {/* Message Input */}
      <MessageInput
        onSend={handleSendMessage}
        disabled={isSending || conversation.settings.onlyAdminsCanSend}
        placeholder={
          conversation.settings.onlyAdminsCanSend
            ? 'Only admins can send messages'
            : 'Type a message...'
        }
        conversationId={conversation._id}
      />
    </div>
  );
};

export default ChatWindow;
