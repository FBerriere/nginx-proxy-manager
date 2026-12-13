## What is a Geo Policy?

A Geo Policy lets visitors in or keeps them out by the country their address belongs
to. It either allows only the countries you list, or blocks the countries you list.

You choose which Proxy Hosts and Passthrough Hosts a policy applies to. A host can
have one policy. A refused visitor of a Proxy Host gets a 403; a refused connection
to a Passthrough Host is closed before anything is exchanged.

Addresses without a known country always get in. Those are mostly private addresses,
such as the ones of your own network.

Let's Encrypt can always reach a host to validate a certificate, whatever its policy.

The country of an address comes from the free database of DB-IP. It is downloaded
when you save the first policy and replaced by the new one every month. Such
databases are not exact: expect the odd address to be placed in the wrong country.
