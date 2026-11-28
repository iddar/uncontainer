use strict;
use warnings;
use IO::Socket::INET;

open my $page, '<', 'public/index.html' or die "index.html: $!";
my $html = do { local $/; <$page> };
my $server = IO::Socket::INET->new(
    LocalAddr => '127.0.0.1', LocalPort => 3000, Listen => 8, ReuseAddr => 1
) or die "listen: $!";
while (my $client = $server->accept()) {
    while (my $line = <$client>) { last if $line eq "\r\n"; }
    print {$client} "HTTP/1.0 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n",
        "Content-Length: ", length($html), "\r\n\r\n", $html;
    close $client;
}
