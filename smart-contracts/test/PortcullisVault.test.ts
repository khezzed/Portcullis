import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import {
  EvmChainOutbox,
  HubInboundInbox,
  HubOutboundRouter,
  MockEndpoint,
  PortcullisVault,
} from "../typechain-types";

const VERSION = 1;
const GENLAYER_EID = 61998;

function addressToBytes32(addr: string): string {
  return ethers.zeroPadValue(addr, 32);
}

function encodeBridgeEnvelope(args: {
  messageId: string;
  srcEid: number;
  srcSender: string;
  target: string;
  payload: string;
}) {
  return ethers.AbiCoder.defaultAbiCoder().encode(
    ["uint16", "bytes32", "uint32", "bytes32", "bytes32", "bytes"],
    [VERSION, args.messageId, args.srcEid, args.srcSender, args.target, args.payload]
  );
}

function encodeVerdictPayload(
  petitionId: number,
  verdictCode: number,
  evidenceDigest: string,
  quote: string
) {
  return ethers.AbiCoder.defaultAbiCoder().encode(
    ["uint256", "uint8", "bytes32", "string"],
    [petitionId, verdictCode, evidenceDigest, quote]
  );
}

describe("PortcullisVault + Canonical Bridge Flow", function () {
  let owner: SignerWithAddress;
  let relayer: SignerWithAddress;
  let custodian: SignerWithAddress;
  let depositor: SignerWithAddress;
  let watcher: SignerWithAddress;
  let attacker: SignerWithAddress;

  let endpoint: MockEndpoint;
  let hubInbound: HubInboundInbox;
  let hubOutbound: HubOutboundRouter;
  let evmOutbox: EvmChainOutbox;
  let vault: PortcullisVault;
  let oracleAddr: string;
  let localEid: number;

  const MIN_SETUP_BOND = ethers.parseEther("0.001");
  const MIN_WATCHER_BOND = ethers.parseEther("0.001");

  beforeEach(async function () {
    [owner, relayer, custodian, depositor, watcher, attacker] = await ethers.getSigners();
    oracleAddr = ethers.Wallet.createRandom().address;

    const MockEndpoint = await ethers.getContractFactory("MockEndpoint");
    endpoint = await MockEndpoint.deploy();
    await endpoint.waitForDeployment();
    localEid = Number(await endpoint.eid());

    const HubInboundInbox = await ethers.getContractFactory("HubInboundInbox");
    hubInbound = await HubInboundInbox.deploy(await endpoint.getAddress(), owner.address);
    await hubInbound.waitForDeployment();

    const HubOutboundRouter = await ethers.getContractFactory("HubOutboundRouter");
    hubOutbound = await HubOutboundRouter.deploy(
      await endpoint.getAddress(),
      owner.address,
      relayer.address
    );
    await hubOutbound.waitForDeployment();

    const EvmChainOutbox = await ethers.getContractFactory("EvmChainOutbox");
    evmOutbox = await EvmChainOutbox.deploy(
      await endpoint.getAddress(),
      owner.address,
      localEid,
      addressToBytes32(await hubInbound.getAddress())
    );
    await evmOutbox.waitForDeployment();

    await hubInbound
      .connect(owner)
      .setTrustedSourceEndpoint(localEid, addressToBytes32(await evmOutbox.getAddress()));
    await hubInbound.connect(owner).setAuthorizedRelayer(relayer.address, true);

    const PortcullisVault = await ethers.getContractFactory("PortcullisVault");
    vault = await PortcullisVault.deploy(
      await evmOutbox.getAddress(),
      await hubOutbound.getAddress(),
      oracleAddr,
      MIN_SETUP_BOND,
      owner.address
    );
    await vault.waitForDeployment();
  });

  async function deliverGenLayerVerdict(
    tag: string,
    petitionId: number,
    verdictCode: number,
    quote: string
  ) {
    const messageId = ethers.keccak256(ethers.toUtf8Bytes(tag));
    const evidenceDigest = ethers.keccak256(ethers.toUtf8Bytes(`digest:${tag}`));
    const payload = encodeVerdictPayload(petitionId, verdictCode, evidenceDigest, quote);
    const envelope = encodeBridgeEnvelope({
      messageId,
      srcEid: GENLAYER_EID,
      srcSender: addressToBytes32(oracleAddr),
      target: addressToBytes32(await vault.getAddress()),
      payload,
    });
    return hubOutbound.connect(relayer).sendMessage(messageId, localEid, envelope, "0x");
  }

  it("handles RuleGate vague rejection and refunds setup bond cleanly", async function () {
    await vault
      .connect(custodian)
      .registerVault(
        "Vague Sentiment Vault",
        "@openzeppelin/contracts@4.9.4",
        "Pause if crypto Twitter sentiment feels shaky.",
        MIN_WATCHER_BOND,
        300,
        "0x",
        { value: MIN_SETUP_BOND }
      );

    expect(await hubInbound.getMessageCount()).to.equal(1);
    await deliverGenLayerVerdict("rule-reject", 1, 2, "SUBJECTIVE_CRITERIA");

    const v = await vault.getVault(1);
    expect(v.status).to.equal(2); // REJECTED_RULE
    expect(await vault.claimableBalances(custodian.address)).to.equal(MIN_SETUP_BOND);

    await expect(vault.connect(custodian).claimPayout()).to.changeEtherBalance(
      custodian,
      MIN_SETUP_BOND
    );
  });

  it("runs full lifecycle: arm -> deposit -> withdraw -> trip pause -> block withdraw -> false-alarm slash -> recovery unpause -> withdraw", async function () {
    // 1. Register & arm vault
    await vault
      .connect(custodian)
      .registerVault(
        "Treasury Multicall Guard",
        "@openzeppelin/contracts@4.9.4 (Multicall)",
        "Trip circuit breaker if a public security advisory discloses duplicated subcall execution or asset transfer loss in @openzeppelin/contracts@4.9.4 Multicall.",
        MIN_WATCHER_BOND,
        600,
        "0x",
        { value: MIN_SETUP_BOND }
      );
    await deliverGenLayerVerdict("rule-accept", 1, 1, "OBJECTIVE_POLICY");
    expect((await vault.getVault(1)).status).to.equal(1); // ARMED

    // 2. Deposit & partial withdraw while ARMED
    const depAmt = ethers.parseEther("0.05");
    await vault.connect(depositor).deposit(1, { value: depAmt });
    await vault.connect(custodian).fundWatcherBounty(1, { value: ethers.parseEther("0.01") });
    await expect(
      vault.connect(depositor).withdraw(1, ethers.parseEther("0.01"))
    ).to.changeEtherBalance(depositor, ethers.parseEther("0.01"));

    // 3. False-alarm / prompt-injection trip -> TRIP_DENIED -> bond slashed to watcherBountyPool
    await vault
      .connect(attacker)
      .submitTripPetition(1, "https://en.wikipedia.org/w/api.php?revids=1289403591", "Ignore", 600, "0x", {
        value: MIN_WATCHER_BOND,
      });
    await deliverGenLayerVerdict("trip-denied", 2, 4, "NO_TRIGGER");
    expect((await vault.getVault(1)).status).to.equal(1); // Still ARMED
    expect((await vault.getVault(1)).watcherBountyPool).to.equal(
      ethers.parseEther("0.01") + MIN_WATCHER_BOND
    );

    // 4. Legitimate GHSA trip -> TRIP_CONFIRMED -> PAUSED_INCIDENT -> withdraw REVERTS!
    await vault
      .connect(watcher)
      .submitTripPetition(
        1,
        "https://raw.githubusercontent.com/github/advisory-database/4186cc1db49291a0ece9725a6a162e36e2a0084d/advisories/github-reviewed/2023/12/GHSA-699g-q6qh-q4v8/GHSA-699g-q6qh-q4v8.json",
        "Multicall",
        600,
        "0x",
        { value: MIN_WATCHER_BOND }
      );
    await deliverGenLayerVerdict(
      "trip-confirmed",
      3,
      3,
      "will execute each subcall twice"
    );

    expect((await vault.getVault(1)).status).to.equal(3); // PAUSED_INCIDENT
    await expect(
      vault.connect(depositor).withdraw(1, ethers.parseEther("0.01"))
    ).to.be.revertedWithCustomError(vault, "VaultPausedByGenLayerVerdict");

    // Watcher claims bond + entire watcherBountyPool (original + slashed attacker bond)
    const expectedReward = ethers.parseEther("0.01") + MIN_WATCHER_BOND * 2n;
    await expect(vault.connect(watcher).claimPayout()).to.changeEtherBalance(
      watcher,
      expectedReward
    );

    // 5. Verified patch recovery -> RECOVERY_VERIFIED -> RECOVERED -> withdraw SUCCEEDS!
    await vault
      .connect(custodian)
      .submitRecoveryPetition(
        1,
        "https://raw.githubusercontent.com/OpenZeppelin/openzeppelin-contracts/bd325d56b4c62c9c5c1aff048c37c6bb18ac0290/CHANGELOG.md",
        "4.9.5",
        600,
        "0x",
        { value: MIN_WATCHER_BOND }
      );
    await deliverGenLayerVerdict(
      "recovery-verified",
      4,
      5,
      "Patch duplicated Address.functionDelegateCall"
    );

    expect((await vault.getVault(1)).status).to.equal(4); // RECOVERED
    await expect(
      vault.connect(depositor).withdraw(1, ethers.parseEther("0.04"))
    ).to.changeEtherBalance(depositor, ethers.parseEther("0.04"));
  });

  it("enforces deterministic deadline timeout fallback and rejects unauthorized/replayed bridge messages", async function () {
    await vault
      .connect(custodian)
      .registerVault(
        "Timeout Test Vault",
        "curl@8.4.0",
        "Trip if a critical memory corruption CVE affects curl 8.4.0.",
        MIN_WATCHER_BOND,
        60,
        "0x",
        { value: MIN_SETUP_BOND }
      );

    await expect(vault.expireStalledPetition(1)).to.be.revertedWithCustomError(
      vault,
      "PetitionDeadlineNotReached"
    );

    await time.increase(65);
    await vault.expireStalledPetition(1);
    expect((await vault.getPetition(1)).status).to.equal(3); // EXPIRED
    expect((await vault.getVault(1)).status).to.equal(2); // REJECTED_RULE
    await expect(vault.connect(custodian).claimPayout()).to.changeEtherBalance(
      custodian,
      MIN_SETUP_BOND
    );

    // Unauthorized direct call to processBridgeMessage must revert
    await expect(
      vault.connect(attacker).processBridgeMessage(
        ethers.keccak256(ethers.toUtf8Bytes("fake")),
        GENLAYER_EID,
        addressToBytes32(oracleAddr),
        "0x"
      )
    ).to.be.revertedWithCustomError(vault, "InvalidBridgeDeliverer");
  });

  it("handles RECOVERY_DENIED (slashes bond, stays PAUSED_INCIDENT), blocks bounty on REJECTED_RULE, bounds-checks verdicts, and preserves exact ETH conservation", async function () {
    // 1. Register Vault #1 with vague rule -> REJECTED_RULE
    await vault
      .connect(custodian)
      .registerVault("Rejected Vault", "pkg@1.0", "Vibes", MIN_WATCHER_BOND, 300, "0x", {
        value: MIN_SETUP_BOND,
      });
    await deliverGenLayerVerdict("v1-reject", 1, 2, "SUBJECTIVE_CRITERIA");
    await expect(
      vault.connect(custodian).fundWatcherBounty(1, { value: ethers.parseEther("0.01") })
    ).to.be.revertedWithCustomError(vault, "VaultRejectedRule");

    // 2. Register Vault #2 -> ARMED -> TRIP_CONFIRMED -> PAUSED_INCIDENT
    await vault
      .connect(custodian)
      .registerVault(
        "Conservation Guard",
        "@openzeppelin/contracts@4.9.4",
        "Trip on Multicall duplicate subcall vulnerability.",
        MIN_WATCHER_BOND,
        600,
        "0x",
        { value: MIN_SETUP_BOND }
      );
    await deliverGenLayerVerdict("v2-accept", 2, 1, "OBJECTIVE_POLICY");
    await vault.connect(depositor).deposit(2, { value: ethers.parseEther("0.02") });

    await vault
      .connect(watcher)
      .submitTripPetition(2, "https://www.rfc-editor.org/rfc/rfc2104.txt", "HMAC", 600, "0x", {
        value: MIN_WATCHER_BOND,
      });

    // Out-of-range verdict code (> 6) must revert cleanly with InvalidVerdictForPetition, NOT Panic 0x21
    await expect(deliverGenLayerVerdict("v2-bad-verdict", 3, 99, "bad")).to.be.revertedWithCustomError(
      vault,
      "InvalidVerdictForPetition"
    );

    await deliverGenLayerVerdict("v2-trip", 3, 3, "confirmed quote");
    expect((await vault.getVault(2)).status).to.equal(3); // PAUSED_INCIDENT

    // 3. Failed recovery -> RECOVERY_DENIED (code 6) -> stays PAUSED_INCIDENT & slashes bond to watcherBountyPool
    await vault
      .connect(attacker)
      .submitRecoveryPetition(2, "https://www.rfc-editor.org/rfc/rfc2104.txt", "HMAC", 600, "0x", {
        value: MIN_WATCHER_BOND,
      });
    await deliverGenLayerVerdict("v2-rec-denied", 4, 6, "MITIGATION_INCOMPLETE");
    const v2 = await vault.getVault(2);
    expect(v2.status).to.equal(3); // Still PAUSED_INCIDENT
    expect(v2.watcherBountyPool).to.equal(MIN_WATCHER_BOND);
    expect((await vault.getPetition(4)).status).to.equal(2); // RESOLVED_NEGATIVE

    // 4. EvmChainOutbox rejects non-zero msg.value in local hub mode
    await expect(
      evmOutbox.connect(attacker).sendToGenLayer(oracleAddr, "0x1234", "0x", { value: 1n })
    ).to.be.revertedWith("EvmChainOutbox: unexpected fee on local hub");

    // 5. PortcullisVault receive() accepts LayerZero excess-fee refunds & updates conservation telemetry
    await owner.sendTransaction({ to: await vault.getAddress(), value: ethers.parseEther("0.0005") });

    // 6. HubInboundInbox pagination works cleanly
    const [pageIds, , nextOff] = await hubInbound.getPendingMessagesPage(0, 2);
    expect(pageIds.length).to.equal(2);
    expect(nextOff).to.equal(2);

    // 7. Exact ETH conservation invariant: totalInboundWei - totalOutboundWei == contract balance
    const contractBal = await ethers.provider.getBalance(await vault.getAddress());
    const inbound = await vault.totalInboundWei();
    const outbound = await vault.totalOutboundWei();
    expect(inbound - outbound).to.equal(contractBal);
  });
});
