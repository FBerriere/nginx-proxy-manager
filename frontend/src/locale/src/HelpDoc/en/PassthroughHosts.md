## What is a Passthrough Host?

A Passthrough Host sends TLS connections on port 443 straight to another server,
without decrypting them. Which connection goes where is decided by the name the
client asks for (SNI). Everything else on port 443 keeps going to your Proxy Hosts,
Redirection Hosts and 404 Hosts as before.

Use it for services that must handle TLS themselves and can't sit behind a normal
Proxy Host, such as a Remote Desktop Gateway.

Because the connection is not decrypted here:

- The certificate has to be installed on the destination server itself.
- Access Lists, custom locations and anything else that looks inside the request
  do not apply.

To keep that certificate in one place, choose a certificate on the SSL tab and
generate a sync secret. The destination server then fetches the certificate from
here whenever it has been renewed. A PowerShell script for a Remote Desktop Gateway
can be downloaded from the same tab.

Port 80 is not affected. You can still add a Proxy Host or Redirection Host for
the same name, for example to redirect http to https.

While at least one Passthrough Host is enabled, HTTPS for all hosts is routed
through the passthrough. The address your hosts see and log is still the client's.
