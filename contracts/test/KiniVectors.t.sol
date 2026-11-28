// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {KiniPool} from "../src/KiniPool.sol";
import {KiniTypes} from "../src/lib/KiniTypes.sol";

/// @notice Fixed EIP-712 vectors shared with `packages/kini-core/src/kini.test.ts`. Both sides assert
///         the same constants, so a change on either side breaks a test. To print fresh values:
///         forge test --match-contract KiniVectorsTest -vv
contract KiniVectorsTest is Test {
    address constant POOL = 0x00000000000000000000000000000000000C1A1A;
    address constant TOKEN = 0x456569838f1d43009A91ebA4263147Afd7233483;
    address constant SUPPLIER = 0x1111111111111111111111111111111111111111;
    address constant BUYER = 0x2222222222222222222222222222222222222222;
    address constant LP = 0x3333333333333333333333333333333333333333;
    address constant FEE_TO = 0x4444444444444444444444444444444444444444;

    // Expected values (keep identical to kini.test.ts).
    bytes32 constant DOMAIN = 0xab97510113d3a5b92250597434b3f10236cc479a0097c75cc138e8891d12e771;
    bytes32 constant QUOTE = 0x5b42e117853e4d7a8ff48888f87871596879e300e066c8f809560ae90f5aa1bc;
    bytes32 constant FINANCE = 0x3402f33ed477a1eb5beeb14fee1d131689754c9260159649b679c1eabcef8b76;
    bytes32 constant CREATE = 0x1fdee6ef16a20890e1c3e3980f62579c4d557c70d4583aa9e2afc625faa23717;
    bytes32 constant APPROVE = 0x1dd9aa3e4447536f6f7c17169c2ace5d5b69b3f6a55d671e7cd6e23120fc3c10;
    bytes32 constant WITHDRAW_SHARES = 0x77a29d5b42f36f5e1337c9c84ba593e244be5dab42e6c24eadf57be8e57b0733;
    bytes32 constant WITHDRAW_COLLATERAL = 0x6989f8c320c2ce064936054d07b29bea2cd2b8234364064c6f9df553456f9721;
    bytes32 constant REPAY_NONCE = 0x4a1cc1b3acfb45295458aa817f693f9bb1727028d88f7f3e96f21d63cdae4721;

    KiniPool internal pool;

    function setUp() public {
        vm.chainId(44005);
        vm.etch(TOKEN, hex"00"); // any code: the constructor only checks the address is non-zero
        deployCodeTo(
            "KiniPool.sol:KiniPool",
            abi.encode(
                TOKEN,
                address(this),
                uint64(60),
                uint64(120 days),
                uint64(120),
                KiniPool.Params({
                    minDiscountBps: 10,
                    maxDiscountBps: 1500,
                    protocolFeeBps: 1000,
                    lateFeeBpsPerDay: 10,
                    maxBuyerExposureBps: 5000,
                    verifiedRatioBps: 5000,
                    trustedRatioBps: 3000,
                    maxQuoteFee: 0.1e6,
                    tierVolume: 50e6
                })
            ),
            POOL
        );
        pool = KiniPool(POOL);
    }

    function _digest(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", pool.domainSeparator(), structHash));
    }

    function test_vectors() public view {
        bytes32 domain = pool.domainSeparator();
        bytes32 quote = pool.hashQuote(
            KiniTypes.Quote({invoiceId: 7, discountBps: 150, quoteFee: 20_000, feeRecipient: FEE_TO, validUntil: 1_800_000_300})
        );
        bytes32 finance = pool.hashFinance(
            KiniTypes.FinanceInvoice({
                supplier: SUPPLIER,
                invoiceId: 7,
                discountBps: 150,
                quoteFee: 20_000,
                nonce: 3,
                deadline: 1_800_000_600
            })
        );
        bytes32 create = _digest(
            KiniTypes.hash(
                KiniTypes.CreateInvoice({
                    supplier: SUPPLIER,
                    buyer: BUYER,
                    faceAmount: 400e6,
                    dueDate: 1_805_184_000,
                    refHash: keccak256("invoice-doc"),
                    nonce: 0,
                    deadline: 1_800_000_600
                })
            )
        );
        bytes32 approve = _digest(
            KiniTypes.hash(KiniTypes.ApproveInvoice({buyer: BUYER, invoiceId: 7, nonce: 1, deadline: 1_800_000_600}))
        );
        bytes32 withdrawShares = _digest(
            KiniTypes.hash(
                KiniTypes.WithdrawShares({lp: LP, shares: 123e12, to: LP, nonce: 2, deadline: 1_800_000_600})
            )
        );
        bytes32 withdrawCollateral = _digest(
            KiniTypes.hash(
                KiniTypes.WithdrawCollateral({buyer: BUYER, amount: 50e6, to: BUYER, nonce: 4, deadline: 1_800_000_600})
            )
        );
        bytes32 repayNonce = pool.authorizationNonce(pool.ACTION_REPAY(), bytes32(uint256(7)));

        console.log("DOMAIN");
        console.logBytes32(domain);
        console.log("QUOTE");
        console.logBytes32(quote);
        console.log("FINANCE");
        console.logBytes32(finance);
        console.log("CREATE");
        console.logBytes32(create);
        console.log("APPROVE");
        console.logBytes32(approve);
        console.log("WITHDRAW_SHARES");
        console.logBytes32(withdrawShares);
        console.log("WITHDRAW_COLLATERAL");
        console.logBytes32(withdrawCollateral);
        console.log("REPAY_NONCE");
        console.logBytes32(repayNonce);

        assertEq(domain, DOMAIN, "domain");
        assertEq(quote, QUOTE, "quote");
        assertEq(finance, FINANCE, "finance");
        assertEq(create, CREATE, "create");
        assertEq(approve, APPROVE, "approve");
        assertEq(withdrawShares, WITHDRAW_SHARES, "withdrawShares");
        assertEq(withdrawCollateral, WITHDRAW_COLLATERAL, "withdrawCollateral");
        assertEq(repayNonce, REPAY_NONCE, "repayNonce");
    }
}
