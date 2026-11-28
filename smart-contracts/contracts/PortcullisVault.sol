// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IBridgeMessageReceiver} from "./interfaces/IBridgeMessageReceiver.sol";
import {BridgeCodec} from "./libs/BridgeCodec.sol";

interface IEvmChainOutbox {
    function sendToGenLayer(
        address targetContract,
        bytes calldata payload,
        bytes calldata options
    ) external payable returns (bytes32 messageId);

    function quoteSendToGenLayer(
        address targetContract,
        bytes calldata payload,
        bytes calldata options
    ) external view returns (uint256 nativeFee, uint256 lzTokenFee);
}

/**
 * @title PortcullisVault
 * @notice Cross-chain EVM treasury & custody vault whose circuit-breaker pause/unpause state
 * is strictly gated by finalized qualitative verdicts bridged from GenLayer StudioNet.
 *
 * Model judges; plain Solidity moves money:
 * - GenLayer validators return only discrete verdict codes + evidence digest + verbatim quote.
 * - PortcullisVault deterministically enforces withdrawal freezes, bond refunds/slashes,
 *   watcher bounty rewards, and stalled-petition timeout fallbacks.
 */
contract PortcullisVault is IBridgeMessageReceiver, Ownable, ReentrancyGuard {
    uint32 public constant GENLAYER_SOURCE_EID = 61998;
    uint64 public constant MIN_TIMEOUT_SECONDS = 30;
    uint64 public constant MAX_TIMEOUT_SECONDS = 30 days;
    uint256 public constant MAX_NAME_BYTES = 128;
    uint256 public constant MAX_DEPENDENCY_BYTES = 160;
    uint256 public constant MAX_MANDATE_BYTES = 1024;
    uint256 public constant MAX_URL_BYTES = 420;
    uint256 public constant MAX_ANCHOR_BYTES = 120;

    enum VaultStatus {
        VETTING,
        ARMED,
        REJECTED_RULE,
        PAUSED_INCIDENT,
        RECOVERED
    }

    enum PetitionKind {
        RULE_VET,
        TRIP_CHECK,
        RECOVERY_CHECK
    }

    enum PetitionStatus {
        PENDING,
        RESOLVED_POSITIVE,
        RESOLVED_NEGATIVE,
        EXPIRED
    }

    enum VerdictCode {
        NONE,
        RULE_ACCEPTED,
        RULE_REJECTED_VAGUE,
        TRIP_CONFIRMED,
        TRIP_DENIED,
        RECOVERY_VERIFIED,
        RECOVERY_DENIED
    }

    struct Vault {
        uint256 id;
        address custodian;
        string name;
        string dependencyTarget;
        string mandateText;
        bytes32 mandateHash;
        VaultStatus status;
        uint256 totalDeposited;
        uint256 watcherBountyPool;
        uint256 minWatcherBond;
        uint256 activeTripPetitionId;
        bytes32 lastEvidenceDigest;
        string lastVerdictQuote;
        bytes32 lastBridgeMessageId;
        uint64 createdAt;
    }

    struct Petition {
        uint256 id;
        uint256 vaultId;
        PetitionKind kind;
        PetitionStatus status;
        address petitioner;
        uint256 bondAmount;
        uint64 createdAt;
        uint64 deadline;
        string evidenceUrl;
        string anchorHint;
        bytes32 outboundMessageId;
        bytes32 verdictMessageId;
        VerdictCode verdict;
        bytes32 evidenceDigest;
        string quote;
    }

    IEvmChainOutbox public evmOutbox;
    address public trustedBridgeDeliverer;
    address public oracleContract;
    bytes32 public trustedOracleBytes32;
    bool public bridgeConfigLocked;

    uint256 public minSetupBond;
    uint256 public nextVaultId = 1;
    uint256 public nextPetitionId = 1;

    mapping(uint256 => Vault) private _vaults;
    mapping(uint256 => Petition) private _petitions;
    mapping(uint256 => mapping(address => uint256)) public userDeposits;
    mapping(address => uint256) public claimableBalances;
    mapping(bytes32 => bool) public processedBridgeMessages;

    // Accounting telemetry for conservation verification
    uint256 public totalInboundWei;
    uint256 public totalOutboundWei;

    error BridgeConfigAlreadyLocked();
    error InvalidBridgeDeliverer();
    error InvalidSourceEid(uint32 got);
    error InvalidOracleSender(bytes32 got);
    error MessageAlreadyProcessed(bytes32 messageId);
    error VaultNotFound(uint256 vaultId);
    error VaultNotActiveForDeposits(uint256 vaultId, VaultStatus status);
    error VaultPausedByGenLayerVerdict(uint256 vaultId, uint256 tripPetitionId);
    error VaultNotPaused(uint256 vaultId, VaultStatus status);
    error VaultNotArmed(uint256 vaultId, VaultStatus status);
    error InsufficientBond(uint256 sent, uint256 required);
    error InsufficientDepositBalance(uint256 requested, uint256 available);
    error InvalidTimeout(uint64 timeoutSeconds);
    error EmptyInput(string field);
    error InputTooLong(string field, uint256 length, uint256 maxAllowed);
    error VaultRejectedRule(uint256 vaultId);
    error PetitionNotFound(uint256 petitionId);
    error PetitionNotPending(uint256 petitionId, PetitionStatus status);
    error PetitionDeadlineNotReached(uint64 deadline, uint64 current);
    error NothingToClaim();
    error EthTransferFailed();
    error InvalidVerdictForPetition(PetitionKind kind, uint8 verdictCode);

    event BridgeConfigUpdated(address indexed evmOutbox, address indexed deliverer, address indexed oracle);
    event BridgeConfigLocked();
    event VaultRegistered(
        uint256 indexed vaultId,
        uint256 indexed petitionId,
        address indexed custodian,
        string name,
        string dependencyTarget,
        bytes32 mandateHash,
        bytes32 outboundMessageId
    );
    event Deposited(uint256 indexed vaultId, address indexed depositor, uint256 amount);
    event Withdrawn(uint256 indexed vaultId, address indexed depositor, uint256 amount);
    event WatcherBountyFunded(uint256 indexed vaultId, address indexed funder, uint256 amount);
    event PetitionSubmitted(
        uint256 indexed petitionId,
        uint256 indexed vaultId,
        PetitionKind kind,
        address indexed petitioner,
        uint256 bondAmount,
        uint64 deadline,
        string evidenceUrl,
        bytes32 outboundMessageId
    );
    event VerdictApplied(
        uint256 indexed petitionId,
        uint256 indexed vaultId,
        VerdictCode verdict,
        VaultStatus newVaultStatus,
        bytes32 indexed bridgeMessageId,
        bytes32 evidenceDigest,
        string quote
    );
    event PetitionExpired(uint256 indexed petitionId, uint256 indexed vaultId, address indexed petitioner, uint256 refundedBond);
    event PayoutClaimed(address indexed recipient, uint256 amount);

    constructor(
        address evmOutbox_,
        address trustedBridgeDeliverer_,
        address oracleContract_,
        uint256 minSetupBond_,
        address owner_
    ) Ownable(owner_) {
        require(evmOutbox_ != address(0), "PortcullisVault: outbox=0");
        require(trustedBridgeDeliverer_ != address(0), "PortcullisVault: deliverer=0");
        evmOutbox = IEvmChainOutbox(evmOutbox_);
        trustedBridgeDeliverer = trustedBridgeDeliverer_;
        oracleContract = oracleContract_;
        if (oracleContract_ != address(0)) {
            trustedOracleBytes32 = BridgeCodec.addressToBytes32(oracleContract_);
        }
        minSetupBond = minSetupBond_;
    }

    function setBridgeConfig(
        address evmOutbox_,
        address trustedBridgeDeliverer_,
        address oracleContract_
    ) external onlyOwner {
        if (bridgeConfigLocked) revert BridgeConfigAlreadyLocked();
        require(evmOutbox_ != address(0), "PortcullisVault: outbox=0");
        require(trustedBridgeDeliverer_ != address(0), "PortcullisVault: deliverer=0");
        require(oracleContract_ != address(0), "PortcullisVault: oracle=0");
        evmOutbox = IEvmChainOutbox(evmOutbox_);
        trustedBridgeDeliverer = trustedBridgeDeliverer_;
        oracleContract = oracleContract_;
        trustedOracleBytes32 = BridgeCodec.addressToBytes32(oracleContract_);
        emit BridgeConfigUpdated(evmOutbox_, trustedBridgeDeliverer_, oracleContract_);
    }

    function lockBridgeConfig() external onlyOwner {
        require(oracleContract != address(0), "PortcullisVault: oracle=0");
        bridgeConfigLocked = true;
        emit BridgeConfigLocked();
    }

    /// @notice Accepts LayerZero excess-fee refunds or direct native transfers.
    receive() external payable {
        totalInboundWei += msg.value;
    }

    function registerVault(
        string calldata name,
        string calldata dependencyTarget,
        string calldata mandateText,
        uint256 minWatcherBond,
        uint64 vetTimeoutSeconds,
        bytes calldata lzOptions
    ) external payable nonReentrant returns (uint256 vaultId, uint256 petitionId, bytes32 outboundMessageId) {
        if (bytes(name).length == 0) revert EmptyInput("name");
        if (bytes(name).length > MAX_NAME_BYTES) revert InputTooLong("name", bytes(name).length, MAX_NAME_BYTES);
        if (bytes(dependencyTarget).length == 0) revert EmptyInput("dependencyTarget");
        if (bytes(dependencyTarget).length > MAX_DEPENDENCY_BYTES) {
            revert InputTooLong("dependencyTarget", bytes(dependencyTarget).length, MAX_DEPENDENCY_BYTES);
        }
        if (bytes(mandateText).length == 0) revert EmptyInput("mandateText");
        if (bytes(mandateText).length > MAX_MANDATE_BYTES) {
            revert InputTooLong("mandateText", bytes(mandateText).length, MAX_MANDATE_BYTES);
        }
        if (vetTimeoutSeconds < MIN_TIMEOUT_SECONDS || vetTimeoutSeconds > MAX_TIMEOUT_SECONDS) {
            revert InvalidTimeout(vetTimeoutSeconds);
        }
        require(oracleContract != address(0), "PortcullisVault: oracle=0");

        vaultId = nextVaultId++;
        petitionId = nextPetitionId++;

        bytes memory payload = abi.encode(
            uint8(PetitionKind.RULE_VET),
            petitionId,
            vaultId,
            dependencyTarget,
            mandateText,
            "",
            ""
        );

        (uint256 lzFee,) = evmOutbox.quoteSendToGenLayer(oracleContract, payload, lzOptions);
        uint256 required = minSetupBond + lzFee;
        if (msg.value < required) revert InsufficientBond(msg.value, required);
        uint256 bondAmount = msg.value - lzFee;

        totalInboundWei += bondAmount;

        bytes32 mandateHash = keccak256(bytes(mandateText));
        uint64 nowTs = uint64(block.timestamp);
        uint64 deadline = nowTs + vetTimeoutSeconds;

        _vaults[vaultId] = Vault({
            id: vaultId,
            custodian: msg.sender,
            name: name,
            dependencyTarget: dependencyTarget,
            mandateText: mandateText,
            mandateHash: mandateHash,
            status: VaultStatus.VETTING,
            totalDeposited: 0,
            watcherBountyPool: 0,
            minWatcherBond: minWatcherBond,
            activeTripPetitionId: 0,
            lastEvidenceDigest: bytes32(0),
            lastVerdictQuote: "",
            lastBridgeMessageId: bytes32(0),
            createdAt: nowTs
        });

        _petitions[petitionId] = Petition({
            id: petitionId,
            vaultId: vaultId,
            kind: PetitionKind.RULE_VET,
            status: PetitionStatus.PENDING,
            petitioner: msg.sender,
            bondAmount: bondAmount,
            createdAt: nowTs,
            deadline: deadline,
            evidenceUrl: "",
            anchorHint: "",
            outboundMessageId: bytes32(0),
            verdictMessageId: bytes32(0),
            verdict: VerdictCode.NONE,
            evidenceDigest: bytes32(0),
            quote: ""
        });

        outboundMessageId = evmOutbox.sendToGenLayer{value: lzFee}(oracleContract, payload, lzOptions);
        _petitions[petitionId].outboundMessageId = outboundMessageId;

        emit VaultRegistered(vaultId, petitionId, msg.sender, name, dependencyTarget, mandateHash, outboundMessageId);
        emit PetitionSubmitted(
            petitionId,
            vaultId,
            PetitionKind.RULE_VET,
            msg.sender,
            bondAmount,
            deadline,
            "",
            outboundMessageId
        );
    }

    function deposit(uint256 vaultId) external payable nonReentrant {
        Vault storage v = _requireVault(vaultId);
        if (v.status != VaultStatus.ARMED && v.status != VaultStatus.RECOVERED) {
            revert VaultNotActiveForDeposits(vaultId, v.status);
        }
        require(msg.value > 0, "PortcullisVault: zero deposit");

        userDeposits[vaultId][msg.sender] += msg.value;
        v.totalDeposited += msg.value;
        totalInboundWei += msg.value;
        emit Deposited(vaultId, msg.sender, msg.value);
    }

    function fundWatcherBounty(uint256 vaultId) external payable nonReentrant {
        Vault storage v = _requireVault(vaultId);
        if (v.status == VaultStatus.REJECTED_RULE) {
            revert VaultRejectedRule(vaultId);
        }
        require(msg.value > 0, "PortcullisVault: zero bounty");
        v.watcherBountyPool += msg.value;
        totalInboundWei += msg.value;
        emit WatcherBountyFunded(vaultId, msg.sender, msg.value);
    }

    function withdraw(uint256 vaultId, uint256 amount) external nonReentrant {
        Vault storage v = _requireVault(vaultId);
        if (v.status == VaultStatus.PAUSED_INCIDENT) {
            revert VaultPausedByGenLayerVerdict(vaultId, v.activeTripPetitionId);
        }
        if (v.status != VaultStatus.ARMED && v.status != VaultStatus.RECOVERED) {
            revert VaultNotArmed(vaultId, v.status);
        }
        uint256 bal = userDeposits[vaultId][msg.sender];
        if (amount == 0 || amount > bal) {
            revert InsufficientDepositBalance(amount, bal);
        }

        userDeposits[vaultId][msg.sender] = bal - amount;
        v.totalDeposited -= amount;
        totalOutboundWei += amount;

        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert EthTransferFailed();
        emit Withdrawn(vaultId, msg.sender, amount);
    }

    function submitTripPetition(
        uint256 vaultId,
        string calldata evidenceUrl,
        string calldata anchorHint,
        uint64 timeoutSeconds,
        bytes calldata lzOptions
    ) external payable nonReentrant returns (uint256 petitionId, bytes32 outboundMessageId) {
        Vault storage v = _requireVault(vaultId);
        if (v.status != VaultStatus.ARMED && v.status != VaultStatus.RECOVERED) {
            revert VaultNotArmed(vaultId, v.status);
        }
        if (bytes(evidenceUrl).length == 0) revert EmptyInput("evidenceUrl");
        if (bytes(evidenceUrl).length > MAX_URL_BYTES) {
            revert InputTooLong("evidenceUrl", bytes(evidenceUrl).length, MAX_URL_BYTES);
        }
        if (bytes(anchorHint).length > MAX_ANCHOR_BYTES) {
            revert InputTooLong("anchorHint", bytes(anchorHint).length, MAX_ANCHOR_BYTES);
        }
        if (timeoutSeconds < MIN_TIMEOUT_SECONDS || timeoutSeconds > MAX_TIMEOUT_SECONDS) {
            revert InvalidTimeout(timeoutSeconds);
        }

        petitionId = nextPetitionId++;
        bytes memory payload = abi.encode(
            uint8(PetitionKind.TRIP_CHECK),
            petitionId,
            vaultId,
            v.dependencyTarget,
            v.mandateText,
            evidenceUrl,
            anchorHint
        );

        (uint256 lzFee,) = evmOutbox.quoteSendToGenLayer(oracleContract, payload, lzOptions);
        uint256 required = v.minWatcherBond + lzFee;
        if (msg.value < required) revert InsufficientBond(msg.value, required);
        uint256 bondAmount = msg.value - lzFee;

        totalInboundWei += bondAmount;
        uint64 nowTs = uint64(block.timestamp);
        uint64 deadline = nowTs + timeoutSeconds;

        _petitions[petitionId] = Petition({
            id: petitionId,
            vaultId: vaultId,
            kind: PetitionKind.TRIP_CHECK,
            status: PetitionStatus.PENDING,
            petitioner: msg.sender,
            bondAmount: bondAmount,
            createdAt: nowTs,
            deadline: deadline,
            evidenceUrl: evidenceUrl,
            anchorHint: anchorHint,
            outboundMessageId: bytes32(0),
            verdictMessageId: bytes32(0),
            verdict: VerdictCode.NONE,
            evidenceDigest: bytes32(0),
            quote: ""
        });

        outboundMessageId = evmOutbox.sendToGenLayer{value: lzFee}(oracleContract, payload, lzOptions);
        _petitions[petitionId].outboundMessageId = outboundMessageId;

        emit PetitionSubmitted(
            petitionId,
            vaultId,
            PetitionKind.TRIP_CHECK,
            msg.sender,
            bondAmount,
            deadline,
            evidenceUrl,
            outboundMessageId
        );
    }

    function submitRecoveryPetition(
        uint256 vaultId,
        string calldata evidenceUrl,
        string calldata anchorHint,
        uint64 timeoutSeconds,
        bytes calldata lzOptions
    ) external payable nonReentrant returns (uint256 petitionId, bytes32 outboundMessageId) {
        Vault storage v = _requireVault(vaultId);
        if (v.status != VaultStatus.PAUSED_INCIDENT) {
            revert VaultNotPaused(vaultId, v.status);
        }
        if (bytes(evidenceUrl).length == 0) revert EmptyInput("evidenceUrl");
        if (bytes(evidenceUrl).length > MAX_URL_BYTES) {
            revert InputTooLong("evidenceUrl", bytes(evidenceUrl).length, MAX_URL_BYTES);
        }
        if (bytes(anchorHint).length > MAX_ANCHOR_BYTES) {
            revert InputTooLong("anchorHint", bytes(anchorHint).length, MAX_ANCHOR_BYTES);
        }
        if (timeoutSeconds < MIN_TIMEOUT_SECONDS || timeoutSeconds > MAX_TIMEOUT_SECONDS) {
            revert InvalidTimeout(timeoutSeconds);
        }

        petitionId = nextPetitionId++;
        bytes memory payload = abi.encode(
            uint8(PetitionKind.RECOVERY_CHECK),
            petitionId,
            vaultId,
            v.dependencyTarget,
            v.mandateText,
            evidenceUrl,
            anchorHint
        );

        (uint256 lzFee,) = evmOutbox.quoteSendToGenLayer(oracleContract, payload, lzOptions);
        uint256 required = v.minWatcherBond + lzFee;
        if (msg.value < required) revert InsufficientBond(msg.value, required);
        uint256 bondAmount = msg.value - lzFee;

        totalInboundWei += bondAmount;
        uint64 nowTs = uint64(block.timestamp);
        uint64 deadline = nowTs + timeoutSeconds;

        _petitions[petitionId] = Petition({
            id: petitionId,
            vaultId: vaultId,
            kind: PetitionKind.RECOVERY_CHECK,
            status: PetitionStatus.PENDING,
            petitioner: msg.sender,
            bondAmount: bondAmount,
            createdAt: nowTs,
            deadline: deadline,
            evidenceUrl: evidenceUrl,
            anchorHint: anchorHint,
            outboundMessageId: bytes32(0),
            verdictMessageId: bytes32(0),
            verdict: VerdictCode.NONE,
            evidenceDigest: bytes32(0),
            quote: ""
        });

        outboundMessageId = evmOutbox.sendToGenLayer{value: lzFee}(oracleContract, payload, lzOptions);
        _petitions[petitionId].outboundMessageId = outboundMessageId;

        emit PetitionSubmitted(
            petitionId,
            vaultId,
            PetitionKind.RECOVERY_CHECK,
            msg.sender,
            bondAmount,
            deadline,
            evidenceUrl,
            outboundMessageId
        );
    }

    function processBridgeMessage(
        bytes32 messageId,
        uint32 sourceEid,
        bytes32 sourceSender,
        bytes calldata payload
    ) external override nonReentrant {
        if (msg.sender != trustedBridgeDeliverer) revert InvalidBridgeDeliverer();
        if (sourceEid != GENLAYER_SOURCE_EID) revert InvalidSourceEid(sourceEid);
        if (sourceSender != trustedOracleBytes32) revert InvalidOracleSender(sourceSender);
        if (processedBridgeMessages[messageId]) revert MessageAlreadyProcessed(messageId);
        processedBridgeMessages[messageId] = true;

        (uint256 petitionId, uint8 verdictRaw, bytes32 evidenceDigest, string memory quote) =
            abi.decode(payload, (uint256, uint8, bytes32, string));

        Petition storage p = _petitions[petitionId];
        if (p.id == 0) revert PetitionNotFound(petitionId);
        if (p.status != PetitionStatus.PENDING) {
            // If petition already expired on EVM before late bridge arrival, ignore safely
            return;
        }

        Vault storage v = _vaults[p.vaultId];
        if (verdictRaw == 0 || verdictRaw > uint8(VerdictCode.RECOVERY_DENIED)) {
            revert InvalidVerdictForPetition(p.kind, verdictRaw);
        }
        VerdictCode verdict = VerdictCode(verdictRaw);
        p.verdictMessageId = messageId;
        p.verdict = verdict;
        p.evidenceDigest = evidenceDigest;
        p.quote = quote;

        if (p.kind == PetitionKind.RULE_VET) {
            if (verdict == VerdictCode.RULE_ACCEPTED) {
                p.status = PetitionStatus.RESOLVED_POSITIVE;
                v.status = VaultStatus.ARMED;
                claimableBalances[p.petitioner] += p.bondAmount;
            } else if (verdict == VerdictCode.RULE_REJECTED_VAGUE) {
                p.status = PetitionStatus.RESOLVED_NEGATIVE;
                v.status = VaultStatus.REJECTED_RULE;
                claimableBalances[p.petitioner] += p.bondAmount;
            } else {
                revert InvalidVerdictForPetition(p.kind, verdictRaw);
            }
        } else if (p.kind == PetitionKind.TRIP_CHECK) {
            if (verdict == VerdictCode.TRIP_CONFIRMED) {
                p.status = PetitionStatus.RESOLVED_POSITIVE;
                if (v.status == VaultStatus.ARMED || v.status == VaultStatus.RECOVERED) {
                    v.status = VaultStatus.PAUSED_INCIDENT;
                    v.activeTripPetitionId = petitionId;
                    uint256 reward = v.watcherBountyPool;
                    v.watcherBountyPool = 0;
                    claimableBalances[p.petitioner] += p.bondAmount + reward;
                } else {
                    // Vault already paused by a prior racing trip; refund honest watcher bond
                    claimableBalances[p.petitioner] += p.bondAmount;
                }
            } else if (verdict == VerdictCode.TRIP_DENIED) {
                p.status = PetitionStatus.RESOLVED_NEGATIVE;
                // Slash false-alarm / prompt-injection bond into vault watcher bounty pool
                v.watcherBountyPool += p.bondAmount;
            } else {
                revert InvalidVerdictForPetition(p.kind, verdictRaw);
            }
        } else if (p.kind == PetitionKind.RECOVERY_CHECK) {
            if (verdict == VerdictCode.RECOVERY_VERIFIED) {
                p.status = PetitionStatus.RESOLVED_POSITIVE;
                if (v.status == VaultStatus.PAUSED_INCIDENT) {
                    v.status = VaultStatus.RECOVERED;
                    v.activeTripPetitionId = 0;
                }
                claimableBalances[p.petitioner] += p.bondAmount;
            } else if (verdict == VerdictCode.RECOVERY_DENIED) {
                p.status = PetitionStatus.RESOLVED_NEGATIVE;
                v.watcherBountyPool += p.bondAmount;
            } else {
                revert InvalidVerdictForPetition(p.kind, verdictRaw);
            }
        }

        v.lastEvidenceDigest = evidenceDigest;
        v.lastVerdictQuote = quote;
        v.lastBridgeMessageId = messageId;

        emit VerdictApplied(petitionId, v.id, verdict, v.status, messageId, evidenceDigest, quote);
    }

    function expireStalledPetition(uint256 petitionId) external nonReentrant {
        Petition storage p = _petitions[petitionId];
        if (p.id == 0) revert PetitionNotFound(petitionId);
        if (p.status != PetitionStatus.PENDING) revert PetitionNotPending(petitionId, p.status);
        if (block.timestamp <= p.deadline) revert PetitionDeadlineNotReached(p.deadline, uint64(block.timestamp));

        p.status = PetitionStatus.EXPIRED;
        Vault storage v = _vaults[p.vaultId];
        if (p.kind == PetitionKind.RULE_VET && v.status == VaultStatus.VETTING) {
            v.status = VaultStatus.REJECTED_RULE;
        }

        claimableBalances[p.petitioner] += p.bondAmount;
        emit PetitionExpired(petitionId, p.vaultId, p.petitioner, p.bondAmount);
    }

    function claimPayout() external nonReentrant {
        uint256 amount = claimableBalances[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimableBalances[msg.sender] = 0;
        totalOutboundWei += amount;

        (bool ok,) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert EthTransferFailed();
        emit PayoutClaimed(msg.sender, amount);
    }

    function getVault(uint256 vaultId) external view returns (Vault memory) {
        return _requireVault(vaultId);
    }

    function getPetition(uint256 petitionId) external view returns (Petition memory) {
        Petition storage p = _petitions[petitionId];
        if (p.id == 0) revert PetitionNotFound(petitionId);
        return p;
    }

    function getVaultCount() external view returns (uint256) {
        return nextVaultId - 1;
    }

    function getPetitionCount() external view returns (uint256) {
        return nextPetitionId - 1;
    }

    function _requireVault(uint256 vaultId) internal view returns (Vault storage) {
        Vault storage v = _vaults[vaultId];
        if (v.id == 0) revert VaultNotFound(vaultId);
        return v;
    }
}
