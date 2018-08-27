import React from 'react';

export default ({ input, label, meta: { error, touched } }) => {
  const inputId = `blog-field-${input.name}`;
  const errorId = `${inputId}-error`;
  const hasError = Boolean(touched && error);

  return (
    <div className={input.name}>
      <label htmlFor={inputId}>{label}</label>
      <input
        id={inputId}
        {...input}
        aria-invalid={hasError}
        aria-describedby={hasError ? errorId : undefined}
        style={{ marginBottom: '5px' }}
      />
      <div
        id={errorId}
        role={hasError ? 'alert' : undefined}
        className="red-text"
        style={{ marginBottom: '20px' }}
      >
        {hasError ? error : null}
      </div>
    </div>
  );
};
