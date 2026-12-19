//! Who is connecting: the player's address (through trusted reverse proxies only), the key the per-address limits
//! count by, and the same-origin check of WebSocket requests.
use axum::http::{header, HeaderMap};
use std::net::IpAddr;

/// An address range such as `172.16.0.0/12` or `fd00::/8`; a lone address is a range of one.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cidr {
    net: IpAddr,
    bits: u8,
}

impl Cidr {
    pub fn parse(s: &str) -> Option<Cidr> {
        let (ip, bits) = s.split_once('/').map_or((s, None), |(ip, b)| (ip, Some(b)));
        let net = ip.parse::<IpAddr>().ok()?.to_canonical();
        let max = if net.is_ipv4() { 32 } else { 128 };
        let bits = match bits {
            Some(b) => b.parse().ok().filter(|b| *b <= max)?,
            None => max,
        };
        Some(Cidr { net, bits })
    }

    /// Comma or space separated ranges; Err holds the first invalid one.
    pub fn parse_list(s: &str) -> Result<Vec<Cidr>, String> {
        s.split([',', ' '])
            .filter(|p| !p.is_empty())
            .map(|p| Cidr::parse(p).ok_or_else(|| p.to_string()))
            .collect()
    }

    pub fn contains(&self, ip: IpAddr) -> bool {
        // the bits that differ, shifted so only the prefix remains (checked_shr: a /0 shifts by the full width)
        match (self.net, ip.to_canonical()) {
            (IpAddr::V4(n), IpAddr::V4(a)) => {
                (u32::from(n) ^ u32::from(a))
                    .checked_shr(32 - self.bits as u32)
                    .unwrap_or(0)
                    == 0
            }
            (IpAddr::V6(n), IpAddr::V6(a)) => {
                (u128::from(n) ^ u128::from(a))
                    .checked_shr(128 - self.bits as u32)
                    .unwrap_or(0)
                    == 0
            }
            _ => false,
        }
    }
}

impl std::fmt::Display for Cidr {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "{}/{}", self.net, self.bits)
    }
}

fn trusted(ip: IpAddr, proxies: &[Cidr]) -> bool {
    proxies.iter().any(|c| c.contains(ip))
}

/// The player's address: the TCP peer or, when the peer is a trusted reverse proxy, the last X-Forwarded-For entry
/// that is not itself a trusted proxy (proxies append the address they saw; what comes before them is the client's
/// word and could be anything). Without trusted proxies the header is never read: anyone could send it.
pub fn client_ip(peer: IpAddr, headers: &HeaderMap, proxies: &[Cidr]) -> IpAddr {
    let mut ip = peer.to_canonical();
    if !trusted(ip, proxies) {
        return ip;
    }
    let forwarded = headers
        .get_all("x-forwarded-for")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .collect::<Vec<_>>()
        .join(",");
    for entry in forwarded.rsplit(',') {
        let Ok(f) = entry.trim().parse::<IpAddr>() else { break };
        ip = f.to_canonical();
        if !trusted(ip, proxies) {
            break;
        }
    }
    ip
}

/// What the per-address limits count by: the address, or for IPv6 its /64 (one home gets a whole /64, so a single
/// client has billions of addresses to rotate through).
pub fn limit_key(ip: IpAddr) -> IpAddr {
    match ip.to_canonical() {
        IpAddr::V6(a) => IpAddr::V6((u128::from(a) & !(u64::MAX as u128)).into()),
        v4 => v4,
    }
}

/// A browser always sends Origin with a WebSocket: it must be this site, or any web page could open rooms (and guess
/// codes) from its visitors' browsers. The host it is compared to is the Host header, or X-Forwarded-Host from a
/// trusted proxy. No Origin (not a browser, e.g. the tests' scripted players) is allowed: it proves nothing either way.
pub fn same_origin(peer: IpAddr, headers: &HeaderMap, proxies: &[Cidr]) -> bool {
    let Some(origin) = headers.get(header::ORIGIN) else {
        return true;
    };
    let Some(origin_host) = origin.to_str().ok().and_then(|o| o.split_once("://")).map(|(_, h)| h) else {
        return false;
    };
    let forwarded = trusted(peer.to_canonical(), proxies)
        .then(|| headers.get("x-forwarded-host"))
        .flatten();
    [headers.get(header::HOST), forwarded]
        .into_iter()
        .flatten()
        .any(|h| h.to_str().is_ok_and(|h| h.eq_ignore_ascii_case(origin_host)))
}
