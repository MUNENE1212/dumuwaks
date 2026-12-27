import React, { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import WriteHelper, { _resetWriterStatus } from './WriteHelper';
import * as svc from '@/services/writer.service';

vi.mock('@/services/writer.service', () => ({ writerEnabled: vi.fn(), writeEmail: vi.fn() }));
const m = vi.mocked(svc);

const Host: React.FC<{ start?: string }> = ({ start = '' }) => {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState(start);
  return (
    <>
      <label>
        Subject
        <input value={subject} onChange={(e) => setSubject(e.target.value)} />
      </label>
      <label>
        Body
        <textarea value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <WriteHelper
        subject={subject}
        body={body}
        audience="provider"
        recipientName="Amina"
        onApply={(v) => {
          setSubject(v.subject);
          setBody(v.body);
        }}
      />
    </>
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  _resetWriterStatus();
});

it('says it is off when the server has no key', async () => {
  m.writerEnabled.mockResolvedValue(false);
  render(<Host />);
  expect(await screen.findByText(/off until the Z\.ai key is set/)).toBeInTheDocument();
});

it('drafts from a purpose, lists the checks, and Undo puts back what was there', async () => {
  m.writerEnabled.mockResolvedValue(true);
  m.writeEmail.mockResolvedValue({ subject: 'Add photos of your work', body: 'Dear Amina,\n\nPlease add photos.', checks: ['Fill in [date].'] });
  render(<Host start="my rough note" />);
  fireEvent.click(await screen.findByText('Writing help'));
  const draft = screen.getByRole('button', { name: 'Write a draft' });
  expect(draft).toBeDisabled();
  fireEvent.change(screen.getByLabelText('What is this email for?'), { target: { value: 'ask for photos' } });
  fireEvent.click(draft);
  await waitFor(() => expect(screen.getByLabelText('Body')).toHaveValue('Dear Amina,\n\nPlease add photos.'));
  expect(screen.getByLabelText('Subject')).toHaveValue('Add photos of your work');
  expect(screen.getByText('Fill in [date].')).toBeInTheDocument();
  expect(m.writeEmail).toHaveBeenCalledWith(expect.objectContaining({ action: 'draft', purpose: 'ask for photos', audience: 'provider', recipientName: 'Amina', tone: 'official', text: 'my rough note' }));

  fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
  expect(screen.getByLabelText('Body')).toHaveValue('my rough note');
  expect(screen.queryByText('Fill in [date].')).not.toBeInTheDocument();
});

it('improve needs words of your own: a quoted email alone does not count', async () => {
  m.writerEnabled.mockResolvedValue(true);
  render(<Host start={'\n\n\nOn Fri, Wanjiru wrote:\n> hello'} />);
  fireEvent.click(await screen.findByText('Writing help'));
  expect(screen.getByRole('button', { name: 'Improve' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Body'), { target: { value: 'sorry we fix\n\n\nOn Fri, Wanjiru wrote:\n> hello' } });
  expect(screen.getByRole('button', { name: 'Improve' })).toBeEnabled();
});

it('shows the server’s refusal in words', async () => {
  m.writerEnabled.mockResolvedValue(true);
  m.writeEmail.mockRejectedValue(new Error('The writing helper did not answer. Try again in a minute.'));
  render(<Host start="hello there" />);
  fireEvent.click(await screen.findByText('Writing help'));
  fireEvent.click(screen.getByRole('button', { name: 'Fix grammar' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('did not answer');
  expect(screen.getByLabelText('Body')).toHaveValue('hello there');
});
