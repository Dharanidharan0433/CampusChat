import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ConversationDTO, MessageDTO } from '@mca/shared';
import { AttachmentCard } from './components/AttachmentCard';
import { MessageArea } from './components/MessageArea';
import { ACADEMIC_DEPARTMENT_OPTIONS, SearchableSelect } from './components/SearchableSelect';
import { formatSessionLastActive } from './lib/sessionFormat';
import { AuthPage } from './pages/AuthPage';
import { LandingPage } from './pages/LandingPage';

describe('CampusChat UI Components (V6)', () => {
  it('renders consumer landing page with V6 headline, clear benefits, and zero dev jargon', () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );

    expect(screen.getByText(/Chat together\./i)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /^Sign In$/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /Create Account/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/bcrypt|JWT|CSRF/i)).toBeNull();
  });

  it('renders simplified single registration form without mandatory academic fields and toggles theme', () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AuthPage initialMode="register" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByLabelText(/Full Name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Email Address$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Phone Number/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Password$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Confirm Password/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create Account/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/academic role/i)).toBeNull();
    expect(screen.queryByLabelText(/username/i)).toBeNull();

    const themeBtn = screen.getByRole('button', { name: /switch to/i });
    fireEvent.click(themeBtn);
    expect(themeBtn).toBeInTheDocument();
  });

  it('filters searchable academic options interactively (used in optional profile details)', () => {
    const onChange = vi.fn();
    render(
      <SearchableSelect
        label="Department"
        value=""
        options={ACADEMIC_DEPARTMENT_OPTIONS}
        onChange={onChange}
      />,
    );
    const input = screen.getByRole('combobox', { name: /department/i });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Data' } });
    const option = screen.getByRole('option', { name: /Data Science & AI/i });
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledWith(
      'Data Science & AI',
      expect.objectContaining({ value: 'Data Science & AI' }),
    );
  });

  it('V6-DEF-01 regression: enforces single-state AttachmentCard lifecycle (Download -> Open + Remove Download without dual Download button)', async () => {
    const attachment = {
      id: 'att-lifecycle-1',
      url: '/api/v1/uploads/test-notes.pdf',
      originalName: 'test-notes.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
    };

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Blob(['%PDF-1.4\n%V6 test'], { type: 'application/pdf' }), {
        status: 200,
        headers: { 'Content-Type': 'application/pdf', 'Content-Length': '13' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(<AttachmentCard attachment={attachment} />);

    // 1. Not downloaded: Download ONLY (no Open button)
    const downloadBtn = await screen.findByRole('button', { name: /Download test-notes\.pdf/i });
    expect(downloadBtn).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Open test-notes\.pdf/i })).toBeNull();

    // 2. Trigger download -> transitions to Downloaded: Open + Remove Download ONLY (NO Download button!)
    fireEvent.click(downloadBtn);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Open test-notes\.pdf/i })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Remove download for test-notes\.pdf/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Download test-notes\.pdf/i })).toBeNull();

    // 3. Remove download -> restores Download ONLY
    fireEvent.click(screen.getByRole('button', { name: /Remove download for test-notes\.pdf/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Download test-notes\.pdf/i })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /^Open test-notes\.pdf/i })).toBeNull();

    vi.unstubAllGlobals();
  });

  it('V6-DEF-02 regression: formatSessionLastActive never produces Invalid Date', () => {
    expect(formatSessionLastActive(undefined, undefined, true)).toBe('Active Now');
    expect(formatSessionLastActive('not-a-date', 'also-invalid', false)).toBe('Recently active');
    expect(formatSessionLastActive(null, '2026-12-08T10:00:00.000Z', false)).not.toContain('Invalid Date');
    expect(formatSessionLastActive('2026-12-08T10:00:00.000Z', null, false)).toContain('Last active');
  });

  it('safely renders message text, reactions, and retry controls without executing HTML/XSS payloads', () => {
    const conv: ConversationDTO = {
      id: 'c1',
      type: 'GROUP',
      title: 'Study Group',
      description: null,
      avatarUrl: null,
      communityId: null,
      isPrivate: false,
      isAnnouncementOnly: false,
      notificationsMuted: false,
      archivedAt: null,
      lastMessageAt: null,
      unreadCount: 0,
      lastMessage: null,
      participants: [],
    };
    const msgs: MessageDTO[] = [
      {
        id: 'm1',
        conversationId: 'c1',
        senderId: 'u2',
        sender: {
          id: 'u2',
          username: 'student2',
          displayName: 'Priya Nair',
          avatarUrl: null,
          academicRole: 'STUDENT',
          institution: 'Tech Univ',
          department: 'CS',
          graduationYear: 2027,
          bio: null,
          lastSeenAt: null,
        },
        replyToId: null,
        replyCount: 0,
        forwardedFromId: null,
        body: '<img src=x onerror=alert(1)> Hello!',
        type: 'TEXT',
        attachments: [],
        receipts: { deliveredCount: 1, readCount: 0, deliveredToUserIds: ['u1'], readByUserIds: [] },
        reactions: [{ emoji: '👍', count: 2, userIds: ['u1', 'u2'] }],
        pinnedAt: null,
        pinnedById: null,
        editedAt: null,
        deletedAt: null,
        createdAt: new Date().toISOString(),
      },
    ];

    render(
      <MessageArea
        conversation={conv}
        community={null}
        messages={msgs}
        pendingMessages={[
          {
            clientTempId: 'temp-1',
            conversationId: 'c1',
            body: 'Failed msg',
            attachmentIds: [],
            status: 'FAILED',
            createdAt: new Date().toISOString(),
          },
        ]}
        hasMore={false}
        searchQuery=""
        searchResults={[]}
        onSearchQueryChange={vi.fn()}
        onLoadOlder={vi.fn()}
        onSendMessage={vi.fn()}
        onRetryPending={vi.fn()}
        onEditMessage={vi.fn()}
        onDeleteMessage={vi.fn()}
        onToggleReaction={vi.fn()}
        onTogglePin={vi.fn()}
        onToggleBookmark={vi.fn()}
        onOpenForward={vi.fn()}
        onOpenThread={vi.fn()}
        onTypingChange={vi.fn()}
        onReportMessage={vi.fn()}
      />,
    );

    expect(screen.getByText('<img src=x onerror=alert(1)> Hello!')).toBeInTheDocument();
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(screen.getByText('👍')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('V6-DEF-13 UI regression: displays password requirements, strength meter, independent visibility toggles, and field-level errors without generic Validation failed', () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AuthPage initialMode="register" />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByText(/At least 8 characters/i)).toBeInTheDocument();
    expect(screen.getByText(/Uppercase, lowercase, numbers & symbols are optional/i)).toBeInTheDocument();

    const pwdInput = screen.getByLabelText(/^Password$/i) as HTMLInputElement;
    const confirmInput = screen.getByLabelText(/Confirm Password/i) as HTMLInputElement;
    expect(pwdInput.type).toBe('password');
    expect(confirmInput.type).toBe('password');

    // Toggle Password independently — Confirm Password stays masked
    fireEvent.click(screen.getByRole('button', { name: /^Show password$/i }));
    expect(pwdInput.type).toBe('text');
    expect(confirmInput.type).toBe('password');

    // Toggle Confirm Password independently — both visible, then toggle Password off
    fireEvent.click(screen.getByRole('button', { name: /^Show confirmation$/i }));
    expect(confirmInput.type).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: /^Hide password$/i }));
    expect(pwdInput.type).toBe('password');
    expect(confirmInput.type).toBe('text');

    // Strength indicator & field-level error feedback
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Aarav' } });
    fireEvent.change(screen.getByLabelText(/^Email Address$/i), { target: { value: 'aarav@campus.edu' } });
    fireEvent.change(screen.getByLabelText(/Phone Number/i), { target: { value: '9876543210' } });
    fireEvent.change(pwdInput, { target: { value: 'password123' } });
    expect(screen.getByText(/Password strength/i)).toBeInTheDocument();
    expect(screen.getByText('Weak')).toBeInTheDocument();

    fireEvent.change(confirmInput, { target: { value: 'mismatch123' } });
    fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));

    expect(screen.queryByText(/^Validation failed$/i)).toBeNull();
    expect(screen.getAllByText(/too common or has appeared in known leaks/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Passwords do not match/i).length).toBeGreaterThanOrEqual(1);

    // Lowercase passphrase updates strength cleanly without uppercase/number requirement errors
    fireEvent.change(pwdInput, { target: { value: 'quiet-campus-library' } });
    expect(screen.getByText('Strong')).toBeInTheDocument();
  });
});
