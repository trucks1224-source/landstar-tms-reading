import { useState } from 'react';

import { matchCustomers } from './customerJump.js';

export default function CustomerJump({ customers, selected, onPick }) {
  const [text, setText] = useState('');
  const matches = matchCustomers(customers, text);
  const go = name => { if (!name) return; onPick(name); setText(''); };
  return (
    <div className="tms-customer-jump">
      <input
        type="text"
        value={text}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); go(matches[0]); }
          if (event.key === 'Escape') setText('');
        }}
        placeholder={`Go to customer… (now: ${selected || 'none'})`}
        aria-label="Go to customer"
        className="tms-slim-input w-full"
      />
      {matches.length > 0 && (
        <div className="tms-customer-jump-list" role="listbox" aria-label="Matching customers">
          {matches.map(name => (
            <button key={name} type="button" role="option" aria-selected={name === selected} onClick={() => go(name)} className="tms-customer-jump-item">
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
