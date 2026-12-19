//! Player address, reverse proxies, per-address limit key, origin check.
use axum::http::{HeaderMap, HeaderValue};
use ctr_server::address::{client_ip, limit_key, same_origin, Cidr};
use std::net::IpAddr;

fn ip(s: &str) -> IpAddr {
    s.parse().unwrap()
}

fn headers(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
    let mut h = HeaderMap::new();
    for (k, v) in pairs {
        h.append(*k, HeaderValue::from_static(v));
    }
    h
}

#[test]
fn cidr_ranges() {
    let docker = Cidr::parse("172.16.0.0/12").unwrap();
    assert!(docker.contains(ip("172.18.0.5")));
    assert!(!docker.contains(ip("172.32.0.1")));
    assert!(docker.contains(ip("::ffff:172.20.1.1")), "IPv4-mapped IPv6 address");
    assert!(Cidr::parse("10.0.0.7").unwrap().contains(ip("10.0.0.7")));
    assert!(!Cidr::parse("10.0.0.7").unwrap().contains(ip("10.0.0.8")));
    assert!(Cidr::parse("0.0.0.0/0").unwrap().contains(ip("8.8.8.8")));
    assert!(Cidr::parse("fd00::/8").unwrap().contains(ip("fd12::1")));
    assert!(!Cidr::parse("fd00::/8").unwrap().contains(ip("10.0.0.1")));
    for bad in ["", "10.0.0.0/33", "fd00::/129", "nope", "10.0.0/8", "10.0.0.0/x"] {
        assert_eq!(Cidr::parse(bad), None, "{bad:?}");
    }
    assert_eq!(Cidr::parse_list(" 10.0.0.0/8, 172.16.0.0/12  ::1").unwrap().len(), 3);
    assert_eq!(Cidr::parse_list("10.0.0.0/8,oops"), Err("oops".to_string()));
    assert!(Cidr::parse_list("").unwrap().is_empty());
}

#[test]
fn forwarded_for_ignored_without_trusted_proxies() {
    // the old rule trusted any private peer: with Docker's published port every client comes from the gateway
    let h = headers(&[("x-forwarded-for", "203.0.113.9")]);
    assert_eq!(client_ip(ip("172.17.0.1"), &h, &[]), ip("172.17.0.1"));
}

#[test]
fn forwarded_for_from_a_trusted_proxy() {
    let proxies = Cidr::parse_list("172.16.0.0/12").unwrap();
    // the client's own entries come first and are not believed: the last one is what the proxy saw
    let h = headers(&[("x-forwarded-for", "1.2.3.4, 203.0.113.9")]);
    assert_eq!(client_ip(ip("172.18.0.2"), &h, &proxies), ip("203.0.113.9"));
    // an untrusted peer can't use the header
    assert_eq!(client_ip(ip("198.51.100.7"), &h, &proxies), ip("198.51.100.7"));
    // a chain of trusted proxies is walked back to the first address that is not one
    let chain = headers(&[("x-forwarded-for", "203.0.113.9, 172.20.0.3")]);
    assert_eq!(client_ip(ip("172.18.0.2"), &chain, &proxies), ip("203.0.113.9"));
    // several header lines count as one list
    let split = headers(&[("x-forwarded-for", "1.2.3.4"), ("x-forwarded-for", "203.0.113.9")]);
    assert_eq!(client_ip(ip("172.18.0.2"), &split, &proxies), ip("203.0.113.9"));
    // garbage or no header: the proxy itself
    assert_eq!(
        client_ip(ip("172.18.0.2"), &headers(&[("x-forwarded-for", "junk")]), &proxies),
        ip("172.18.0.2")
    );
    assert_eq!(
        client_ip(ip("172.18.0.2"), &HeaderMap::new(), &proxies),
        ip("172.18.0.2")
    );
}

#[test]
fn ipv6_limited_per_64() {
    assert_eq!(
        limit_key(ip("2001:db8:1:2:aaaa::1")),
        limit_key(ip("2001:db8:1:2:ffff::9"))
    );
    assert_ne!(limit_key(ip("2001:db8:1:2::1")), limit_key(ip("2001:db8:1:3::1")));
    assert_eq!(limit_key(ip("203.0.113.9")), ip("203.0.113.9"));
    assert_eq!(limit_key(ip("::ffff:203.0.113.9")), ip("203.0.113.9"));
}

#[test]
fn origin_must_be_this_site() {
    let peer = ip("172.18.0.2");
    let proxies = Cidr::parse_list("172.16.0.0/12").unwrap();
    assert!(same_origin(
        peer,
        &headers(&[("host", "localhost:8080"), ("origin", "http://localhost:8080")]),
        &[]
    ));
    assert!(same_origin(
        peer,
        &headers(&[("host", "CTR.example.com"), ("origin", "https://ctr.example.com")]),
        &[]
    ));
    assert!(!same_origin(
        peer,
        &headers(&[("host", "ctr.example.com"), ("origin", "https://evil.example")]),
        &[]
    ));
    assert!(!same_origin(
        peer,
        &headers(&[("host", "ctr.example.com"), ("origin", "null")]),
        &[]
    ));
    assert!(!same_origin(
        peer,
        &headers(&[("host", "localhost:8080"), ("origin", "http://localhost:9090")]),
        &[]
    ));
    // no Origin: not a browser
    assert!(same_origin(peer, &headers(&[("host", "localhost:8080")]), &[]));
    // a proxy that rewrites Host: its X-Forwarded-Host, only when it is trusted
    let rewritten = headers(&[
        ("host", "192.168.1.20:8080"),
        ("x-forwarded-host", "ctr.example.com"),
        ("origin", "https://ctr.example.com"),
    ]);
    assert!(same_origin(peer, &rewritten, &proxies));
    assert!(!same_origin(peer, &rewritten, &[]));
}
