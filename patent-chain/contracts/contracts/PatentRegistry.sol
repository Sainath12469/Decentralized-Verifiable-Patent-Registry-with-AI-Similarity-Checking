// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/**
 * @title PatentRegistry
 * @notice Append-only record of patent statuses. AI suggests, humans decide, rules verify,
 *         the blockchain records. The contract never decides similarity; it only enforces
 *         filing-priority rules and verifies the Patent Approval Office (PAO) ECDSA signature.
 */
contract PatentRegistry {
    enum Status {
        NONE,
        PENDING_CONFLICT_REVIEW,
        APPROVED_PAO_SIGNED,
        APPROVED_FILING_PRIORITY,
        APPROVED_SIMILAR,
        INVALID
    }

    enum DecisionType {
        NONE,
        APPROVE,
        PRIORITY,
        FLAG,
        OVERLAP_PROVED,
        SIMILAR_NOT_SAME
    }

    struct Patent {
        bytes32 docHash;
        address owner;
        uint64 filingTimestamp;
        Status status;
        bytes32 conflictsWith;
        bytes32 supersededBy;
    }

    struct HistoryEntry {
        Status status;
        DecisionType decisionType;
        bytes32 decisionHash;
        bytes32 ref;
        uint64 timestamp;
        bytes signature;
    }

    struct Decision {
        bytes32 nonce;
        uint64 issuedAt;
        bytes sig;
    }

    address public immutable backend;
    address public immutable pao;
    mapping(bytes32 => bool) public usedNonce;

    mapping(bytes32 => Patent) private patents;
    mapping(bytes32 => HistoryEntry[]) private histories;

    // secp256k1 half order: signatures with s above this are malleable and rejected
    uint256 private constant HALF_ORDER =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    event StatusChanged(
        bytes32 indexed id,
        Status status,
        DecisionType decisionType,
        bytes32 decisionHash,
        bytes32 ref
    );

    modifier onlyBackend() {
        require(msg.sender == backend, "not backend");
        _;
    }

    constructor(address backend_, address pao_) {
        require(backend_ != address(0) && pao_ != address(0), "zero address");
        backend = backend_;
        pao = pao_;
    }

    // ------------------------------------------------------------------ writes

    /// @notice Normal path: PAO-signed approval of a patent with no conflict.
    function registerPatent(
        bytes32 id,
        address owner,
        bytes32 docHash,
        uint64 filingTs,
        Decision calldata d
    ) external onlyBackend {
        require(!exists(id), "already recorded");
        bytes32 digest = computeDigest(id, docHash, uint8(DecisionType.APPROVE), bytes32(0), d.nonce, d.issuedAt);
        _checkDecision(digest, d);

        patents[id] = Patent({
            docHash: docHash,
            owner: owner,
            filingTimestamp: filingTs,
            status: Status.APPROVED_PAO_SIGNED,
            conflictsWith: bytes32(0),
            supersededBy: bytes32(0)
        });
        _push(id, Status.APPROVED_PAO_SIGNED, DecisionType.APPROVE, digest, bytes32(0), d.sig);
    }

    /// @notice Case I: the older-filed patent is approved directly by filing priority.
    function approveByPriority(
        bytes32 id,
        address owner,
        bytes32 docHash,
        uint64 filingTs,
        bytes32 other
    ) external onlyBackend {
        require(!exists(id), "already recorded");
        require(exists(other), "other not recorded");
        require(filingTs < patents[other].filingTimestamp, "not older");

        patents[id] = Patent({
            docHash: docHash,
            owner: owner,
            filingTimestamp: filingTs,
            status: Status.APPROVED_FILING_PRIORITY,
            conflictsWith: other,
            supersededBy: bytes32(0)
        });
        _push(id, Status.APPROVED_FILING_PRIORITY, DecisionType.PRIORITY, bytes32(0), other, "");
    }

    /// @notice Case I: an already-approved later-filed patent is sent back to the PAO.
    function flagPending(bytes32 id, bytes32 other) external onlyBackend {
        require(exists(id) && exists(other), "unknown patent");
        Status s = patents[id].status;
        require(
            s == Status.APPROVED_PAO_SIGNED ||
                s == Status.APPROVED_FILING_PRIORITY ||
                s == Status.APPROVED_SIMILAR,
            "not approved"
        );
        require(patents[id].filingTimestamp > patents[other].filingTimestamp, "not later");

        patents[id].status = Status.PENDING_CONFLICT_REVIEW;
        patents[id].conflictsWith = other;
        _push(id, Status.PENDING_CONFLICT_REVIEW, DecisionType.FLAG, bytes32(0), other, "");
    }

    /// @notice Case II: a later-filed patent conflicting with a recorded one starts as pending.
    function recordPending(
        bytes32 id,
        address owner,
        bytes32 docHash,
        uint64 filingTs,
        bytes32 other
    ) external onlyBackend {
        require(!exists(id), "already recorded");
        require(exists(other), "other not recorded");
        require(filingTs >= patents[other].filingTimestamp, "not later");

        patents[id] = Patent({
            docHash: docHash,
            owner: owner,
            filingTimestamp: filingTs,
            status: Status.PENDING_CONFLICT_REVIEW,
            conflictsWith: other,
            supersededBy: bytes32(0)
        });
        _push(id, Status.PENDING_CONFLICT_REVIEW, DecisionType.FLAG, bytes32(0), other, "");
    }

    /// @notice PAO-signed resolution of a pending conflict for the later-filed patent.
    function applyDecision(
        bytes32 id,
        DecisionType t,
        bytes32 ref,
        Decision calldata d
    ) external onlyBackend {
        require(exists(id), "unknown patent");
        Patent storage p = patents[id];
        require(p.status == Status.PENDING_CONFLICT_REVIEW, "not pending");
        require(t == DecisionType.OVERLAP_PROVED || t == DecisionType.SIMILAR_NOT_SAME, "bad decision type");
        require(ref == p.conflictsWith, "wrong reference");
        require(p.filingTimestamp >= patents[ref].filingTimestamp, "not later-filed");

        bytes32 digest = computeDigest(id, p.docHash, uint8(t), ref, d.nonce, d.issuedAt);
        _checkDecision(digest, d);

        if (t == DecisionType.OVERLAP_PROVED) {
            p.status = Status.INVALID;
            p.supersededBy = ref;
        } else {
            p.status = Status.APPROVED_SIMILAR;
        }
        _push(id, p.status, t, digest, ref, d.sig);
    }

    // ------------------------------------------------------------------- reads

    function exists(bytes32 id) public view returns (bool) {
        return patents[id].status != Status.NONE;
    }

    function verify(bytes32 id) external view returns (bool) {
        Status s = patents[id].status;
        return
            s == Status.APPROVED_PAO_SIGNED ||
            s == Status.APPROVED_FILING_PRIORITY ||
            s == Status.APPROVED_SIMILAR;
    }

    function getPatent(bytes32 id) external view returns (Patent memory) {
        return patents[id];
    }

    function getHistory(bytes32 id) external view returns (HistoryEntry[] memory) {
        return histories[id];
    }

    /// @notice Digest the PAO signs (EIP-191 personal_sign over these 32 bytes).
    function computeDigest(
        bytes32 id,
        bytes32 docHash,
        uint8 t,
        bytes32 ref,
        bytes32 nonce,
        uint64 issuedAt
    ) public pure returns (bytes32) {
        return keccak256(abi.encode(id, docHash, t, ref, nonce, issuedAt));
    }

    // ---------------------------------------------------------------- internal

    function _push(
        bytes32 id,
        Status status,
        DecisionType t,
        bytes32 decisionHash,
        bytes32 ref,
        bytes memory signature
    ) private {
        // block.timestamp is used only to timestamp the history entry, never for priority.
        histories[id].push(
            HistoryEntry({
                status: status,
                decisionType: t,
                decisionHash: decisionHash,
                ref: ref,
                timestamp: uint64(block.timestamp),
                signature: signature
            })
        );
        emit StatusChanged(id, status, t, decisionHash, ref);
    }

    function _checkDecision(bytes32 digest, Decision calldata d) private {
        require(!usedNonce[d.nonce], "nonce used");
        bytes memory sig = d.sig;
        require(sig.length == 65, "bad PAO signature");

        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
        require((v == 27 || v == 28) && uint256(s) <= HALF_ORDER, "bad PAO signature");

        bytes32 ethHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        address signer = ecrecover(ethHash, v, r, s);
        require(signer != address(0) && signer == pao, "bad PAO signature");

        usedNonce[d.nonce] = true;
    }
}
