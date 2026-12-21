import React, { useState, useRef, KeyboardEvent, useEffect } from 'react';
import VoiceNoteRecorder from './VoiceNoteRecorder';
import { socketService } from '@/services/socket';

interface MessageInputProps {
  /** Resolve to false when the message did not go: the draft is kept. */
  onSend: (message: { text?: string; type: 'text' | 'audio' | 'image' | 'location'; audioBlob?: Blob; duration?: number }) => void | Promise<boolean | void>;
  disabled?: boolean;
  placeholder?: string;
  conversationId?: string;
}

const MessageInput: React.FC<MessageInputProps> = ({
  onSend,
  disabled = false,
  placeholder = 'Type a message...',
  conversationId,
}) => {
  const [message, setMessage] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [showVoiceRecorder, setShowVoiceRecorder] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cleanup typing timeout on unmount
  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
    };
  }, []);

  // Handle typing indicator with debounce
  const handleTypingIndicator = (isTyping: boolean) => {
    if (conversationId) {
      if (isTyping) {
        socketService.emitTypingStart(conversationId);
      } else {
        socketService.emitTypingStop(conversationId);
      }
    }
  };

  // Debounce typing stop
  const debouncedStopTyping = () => {
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = setTimeout(() => {
      handleTypingIndicator(false);
      setIsTyping(false);
    }, 2000);
  };

  const handleSend = async () => {
    const trimmedMessage = message.trim();
    if (!trimmedMessage || disabled) return;

    const sent = await onSend({
      text: trimmedMessage,
      type: 'text',
    });
    if (sent === false) return; // refused (e.g. sending too fast): keep what they wrote

    setMessage('');
    setIsTyping(false);

    // Reset textarea height
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Send on Enter (without Shift)
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setMessage(e.target.value);

    // Auto-resize textarea
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 150)}px`;
    }

    // Typing indicator
    if (!isTyping && e.target.value.length > 0) {
      setIsTyping(true);
      handleTypingIndicator(true);
    } else if (isTyping && e.target.value.length === 0) {
      setIsTyping(false);
      handleTypingIndicator(false);
    } else if (isTyping && e.target.value.length > 0) {
      // Debounce typing stop
      debouncedStopTyping();
    }
  };

  // Handle voice note send
  const handleVoiceSend = (audioBlob: Blob, duration: number) => {
    onSend({
      type: 'audio',
      audioBlob,
      duration,
    });
    setShowVoiceRecorder(false);
  };

  // Handle voice note cancel
  const handleVoiceCancel = () => {
    setShowVoiceRecorder(false);
  };

  return (
    <div className="border-t border-line bg-surface-200 p-4">
      {/* Voice recorder modal */}
      {showVoiceRecorder && (
        <div className="mb-4">
          <VoiceNoteRecorder
            onSend={handleVoiceSend}
            onCancel={handleVoiceCancel}
            maxDuration={60}
          />
        </div>
      )}

      <div className="flex items-end gap-2">
        {/* Emoji and attach buttons removed: neither was wired to anything. */}

        {/* Message textarea */}
        <div className="flex-1 relative">
          <textarea
            ref={textareaRef}
            value={message}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            disabled={disabled}
            rows={1}
            className="w-full px-4 py-2 border border-line-strong bg-surface-300 text-ink placeholder-ink-faint rounded-lg focus:outline-none focus:ring-2 focus:ring-primary resize-none max-h-[150px] disabled:bg-surface-200 disabled:cursor-not-allowed"
            style={{
              minHeight: '42px',
              overflowY: 'auto',
            }}
          />
        </div>

        {/* Send button */}
        <button
          type="button"
          onClick={handleSend}
          disabled={disabled || !message.trim()}
          className="p-2 bg-primary text-on-lumen rounded-lg hover:bg-primary-dark transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0"
          title="Send message (Enter)"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"
            />
          </svg>
        </button>
      </div>

      {/* Helper text */}
      <div className="mt-2 text-xs text-ink-muted">
        Press Enter to send, Shift + Enter for new line. Voice messages up to 60 seconds.
      </div>
    </div>
  );
};

export default MessageInput;
