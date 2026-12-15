const crypto = require('node:crypto');

const PROPOSAL_TTL_MS = 15 * 60 * 1000;

// shortcut: in-memory store resets on server restart; move to MySQL if multi-instance or persistence is needed.
const proposalsById = new Map();
const activeProposalBySession = new Map();

const sessionKey = (userId, sessionId) => `${userId}:${sessionId}`;

const isExpired = (proposal, now = Date.now()) =>
    new Date(proposal.expires_at).getTime() <= now;

const cleanupExpiredProposals = (now = Date.now()) => {
    for (const [id, proposal] of proposalsById) {
        if (!isExpired(proposal, now)) continue;
        const key = sessionKey(proposal.user_id, proposal.session_id);
        if (activeProposalBySession.get(key) === id) activeProposalBySession.delete(key);
        proposalsById.delete(id);
    }
};

const toClientProposal = ({ user_id, session_id, ...proposal }) => proposal;

const invalidateSessionProposals = ({ userId, sessionId }) => {
    if (!userId || !sessionId) return;
    const key = sessionKey(userId, sessionId);
    const id = activeProposalBySession.get(key);
    if (!id) return;
    const proposal = proposalsById.get(id);
    if (proposal && proposal.status === 'PENDING') {
        proposal.status = 'INVALIDATED';
    }
    activeProposalBySession.delete(key);
};

const createProposal = ({ userId, sessionId, data }) => {
    cleanupExpiredProposals();
    invalidateSessionProposals({ userId, sessionId });
    const now = Date.now();
    const id = crypto.randomUUID();
    const proposal = {
        ...data,
        id,
        user_id: userId,
        session_id: sessionId,
        textConfirmable: true,
        status: 'PENDING',
        created_at: new Date(now),
        expires_at: new Date(now + PROPOSAL_TTL_MS),
    };
    proposalsById.set(id, proposal);
    activeProposalBySession.set(sessionKey(userId, sessionId), id);
    return toClientProposal(proposal);
};

const disableProposalTextConfirmation = ({ id }) => {
    const proposal = proposalsById.get(id);
    if (proposal && proposal.status === 'PENDING') {
        proposal.textConfirmable = false;
    }
};

const getActiveProposalForSession = ({ userId, sessionId }) => {
    cleanupExpiredProposals();
    if (!userId || !sessionId) return null;
    const key = sessionKey(userId, sessionId);
    const id = activeProposalBySession.get(key);
    if (!id) return null;
    const proposal = proposalsById.get(id);
    if (!proposal || proposal.status !== 'PENDING') {
        activeProposalBySession.delete(key);
        return null;
    }
    return { ...proposal };
};

const claimProposal = ({ id, userId }) => {
    cleanupExpiredProposals();
    const proposal = proposalsById.get(id);
    if (!proposal || proposal.user_id !== userId) {
        return { notFound: true };
    }
    const key = sessionKey(proposal.user_id, proposal.session_id);
    if (proposal.status !== 'PENDING') {
        return { alreadyUsed: true, status: proposal.status };
    }
    proposal.status = 'CONSUMED';
    if (activeProposalBySession.get(key) === id) activeProposalBySession.delete(key);
    return { proposal: { ...proposal } };
};

const clearAllProposals = () => {
    proposalsById.clear();
    activeProposalBySession.clear();
};

module.exports = {
    PROPOSAL_TTL_MS,
    createProposal,
    getActiveProposalForSession,
    disableProposalTextConfirmation,
    invalidateSessionProposals,
    claimProposal,
    clearAllProposals,
};
