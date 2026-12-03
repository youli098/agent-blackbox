// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AuditRegistry
/// @notice On-chain mirror of Agent Black Box epoch roots.
///
/// Hedera HCS gives an ordered, immutable log; this contract gives an EVM-callable one, so a
/// contract (or a wallet, or another agent) can check "does this record belong to the epoch the
/// agent says it does?" without talking to our API or reading a JSONL file.
///
/// The Merkle construction matches the TypeScript verifier exactly: leaves are sha256 hashes,
/// pairs are concatenated in sorted order, so the same proof verifies here and offline.
contract AuditRegistry {
    struct Epoch {
        bytes32 root;
        uint32 firstSeq;
        uint32 lastSeq;
        uint64 anchoredAt;
        address signer;   // who published the anchor (the agent key)
        bytes signature;  // EIP-191 signature over the canonical anchor payload
    }

    mapping(uint256 => Epoch) public epochs;
    uint256 public anchoredCount;

    event Anchored(uint256 indexed epoch, bytes32 root, uint32 firstSeq, uint32 lastSeq, address indexed signer);

    error EpochExists();
    error EmptyRoot();

    function anchor(
        uint256 epoch,
        bytes32 root,
        uint32 firstSeq,
        uint32 lastSeq,
        bytes calldata signature
    ) external {
        if (root == bytes32(0)) revert EmptyRoot();
        if (epochs[epoch].root != bytes32(0)) revert EpochExists();
        epochs[epoch] = Epoch({
            root: root,
            firstSeq: firstSeq,
            lastSeq: lastSeq,
            anchoredAt: uint64(block.timestamp),
            signer: msg.sender,
            signature: signature
        });
        anchoredCount += 1;
        emit Anchored(epoch, root, firstSeq, lastSeq, msg.sender);
    }

    /// @notice Verify a Merkle inclusion proof against an anchored epoch root.
    function verifyInclusion(uint256 epoch, bytes32 leaf, bytes32[] calldata proof) public view returns (bool) {
        bytes32 root = epochs[epoch].root;
        if (root == bytes32(0)) return false;
        bytes32 h = leaf;
        for (uint256 i = 0; i < proof.length; i++) {
            h = _hashPair(h, proof[i]);
        }
        return h == root;
    }

    function epochRoot(uint256 epoch) external view returns (bytes32) {
        return epochs[epoch].root;
    }

    function _hashPair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b
            ? sha256(abi.encodePacked(a, b))
            : sha256(abi.encodePacked(b, a));
    }
}
