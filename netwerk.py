"""Legosorteer - bereikbaar maken in het thuisnetwerk (tablet/telefoon).

- IP-adressen van deze pc in het lokale netwerk
- zelfondertekend HTTPS-certificaat (nodig voor de live camera in de browser van de tablet)
- QR-codes om de tablet in één keer te koppelen
"""
import datetime
import ipaddress
import os
import socket


def lan_ips():
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("192.168.0.1", 80))   # er wordt niets verstuurd; alleen het juiste netwerk kiezen
        ips.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if ip not in ips:
                ips.append(ip)
    except OSError:
        pass
    privé = [ip for ip in ips if ipaddress.ip_address(ip).is_private and not ip.startswith("127.")]
    return privé or [ip for ip in ips if not ip.startswith("127.")]


def certificaat(map_, ips):
    """Maakt (of hergebruikt) een certificaat voor deze pc. Geeft (cert, key) of None."""
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.x509.oid import NameOID
    except ImportError:
        return None
    cert_p, key_p, san_p = (os.path.join(map_, n) for n in ("legosorteer-cert.pem", "legosorteer-key.pem", "legosorteer-san.txt"))
    naam = socket.gethostname()
    san_tekst = ",".join(sorted(set(ips + ["127.0.0.1", naam, "localhost"])))
    if os.path.exists(cert_p) and os.path.exists(key_p) and os.path.exists(san_p) \
            and open(san_p, encoding="utf-8").read() == san_tekst:
        return cert_p, key_p
    sleutel = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    onderwerp = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"Legosorteer ({naam})")])
    alt = [x509.DNSName("localhost"), x509.DNSName(naam)]
    for ip in set(ips + ["127.0.0.1"]):
        alt.append(x509.IPAddress(ipaddress.ip_address(ip)))
    nu = datetime.datetime.now(datetime.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(onderwerp).issuer_name(onderwerp)
            .public_key(sleutel.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(nu - datetime.timedelta(days=1)).not_valid_after(nu + datetime.timedelta(days=3650))
            .add_extension(x509.SubjectAlternativeName(alt), critical=False)
            .sign(sleutel, hashes.SHA256()))
    os.makedirs(map_, exist_ok=True)
    with open(key_p, "wb") as f:
        f.write(sleutel.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
                                      serialization.NoEncryption()))
    with open(cert_p, "wb") as f:
        f.write(cert.public_bytes(serialization.Encoding.PEM))
    with open(san_p, "w", encoding="utf-8") as f:
        f.write(san_tekst)
    return cert_p, key_p


def qr_svg(tekst):
    try:
        import qrcode
        import qrcode.image.svg
    except ImportError:
        return ""
    img = qrcode.make(tekst, image_factory=qrcode.image.svg.SvgPathFillImage, box_size=10, border=2)
    return img.to_string(encoding="unicode")
