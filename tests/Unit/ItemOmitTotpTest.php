<?php

declare(strict_types=1);

/*
 * Part of TeamPass, a collaborative passwords manager.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/../../app/sources/otp.functions.php';

/**
 * item/get?omit_totp=1 and item/otpItems serve authenticator clients (browser extension)
 * without ever sending the TOTP seed.
 */
final class ItemOmitTotpTest extends TestCase
{
    public function testTheSeedIsEmptiedAndPresenceIsReported(): void
    {
        $items = itemsWithoutTotpSecret([
            ['id' => 1, 'pwd' => 'p', 'totp' => 'JBSWY3DPEHPK3PXP', 'totp_digits' => 6],
            ['id' => 2, 'pwd' => 'q', 'totp' => ''],
            ['id' => 3, 'pwd' => 'r'],
        ]);

        self::assertSame('', $items[0]['totp']);
        self::assertSame(1, $items[0]['has_otp']);
        self::assertSame(6, $items[0]['totp_digits']);
        self::assertSame('p', $items[0]['pwd']);
        self::assertSame(0, $items[1]['has_otp']);
        self::assertSame('', $items[2]['totp']);
        self::assertSame(0, $items[2]['has_otp']);
        self::assertStringNotContainsString('JBSWY3DPEHPK3PXP', (string) json_encode($items));
    }

    public function testGetActionAppliesTheFilterOnRequest(): void
    {
        $source = (string) file_get_contents(__DIR__ . '/../../app/api/Controller/Api/ItemController.php');
        $start = strpos($source, 'public function getAction(');
        self::assertIsInt($start);
        $body = substr($source, $start, (int) strpos($source, '//end getAction()', $start) - $start);

        self::assertStringContainsString("\$arrQueryStringParams['omit_totp']", $body);
        self::assertStringContainsString('itemsWithoutTotpSecret($arrItems)', $body);
    }

    public function testOtpItemsNeverReadsTheSecret(): void
    {
        $source = (string) file_get_contents(__DIR__ . '/../../app/api/Controller/Api/ItemController.php');
        $start = strpos($source, 'public function otpItemsAction(');
        self::assertIsInt($start);
        $body = substr($source, $start, (int) strpos($source, '//end otpItemsAction()', $start) - $start);

        self::assertStringNotContainsString('secret', strtolower(str_replace('share_key', '', $body)));
        self::assertStringNotContainsString('cryption(', $body);
        self::assertStringNotContainsString('getUserPrivateKey', $body);
        // Same visibility as the other list endpoints.
        self::assertStringContainsString('getLiveItemReadScope($userData', $body);
        self::assertStringContainsString("getItemRestrictionSqlConstraint('i', \$userId)", $body);
        self::assertStringContainsString('sharekeys_items', $body);
        self::assertStringContainsString('o.enabled = 1', $body);
    }
}
