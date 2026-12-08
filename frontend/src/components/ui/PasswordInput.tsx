import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import Input, { InputProps } from './Input';

/** A password field with a show/hide control. */
const PasswordInput = React.forwardRef<HTMLInputElement, Omit<InputProps, 'type' | 'endAdornment'>>((props, ref) => {
  const [visible, setVisible] = useState(false);
  return (
    <Input
      ref={ref}
      type={visible ? 'text' : 'password'}
      endAdornment={
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          className="flex h-9 w-10 items-center justify-center text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-lumen"
        >
          {visible ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
        </button>
      }
      {...props}
    />
  );
});

PasswordInput.displayName = 'PasswordInput';

export default PasswordInput;
