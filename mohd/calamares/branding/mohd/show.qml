// SPDX-License-Identifier: CC0-1.0
// Diaporama MOHD affiché pendant l'installation.
import QtQuick 2.15
import calamares.slideshow 1.0

Presentation
{
    id: presentation

    Timer {
        interval: 15000
        running: presentation.activatedInCalamares
        repeat: true
        onTriggered: presentation.goToNextSlide()
    }

    Slide {
        anchors.fill: parent

        Rectangle {
            anchors.fill: parent
            color: "#030030"
            Column {
                anchors.centerIn: parent
                width: parent.width * 0.8
                spacing: 24
                Text {
                    width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                    color: "#ffffff"; font.family: "Poppins"; font.weight: Font.DemiBold; font.pixelSize: 34
                    text: "Bienvenue sur MOHD"
                }
                Rectangle { width: 80; height: 4; color: "#ec2443"; anchors.horizontalCenter: parent.horizontalCenter }
                Text {
                    width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                    color: "#ffffff"; font.family: "Open Sans"; font.pixelSize: 18; textFormat: Text.PlainText
                    text: "Une machine de régie prête pour vos événements, basée sur CachyOS."
                }
            }
        }
    }

    Slide {
        anchors.fill: parent

        Rectangle {
            anchors.fill: parent
            color: "#030030"
            Column {
                anchors.centerIn: parent
                width: parent.width * 0.8
                spacing: 24
                Text {
                    width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                    color: "#ffffff"; font.family: "Poppins"; font.weight: Font.DemiBold; font.pixelSize: 34
                    text: "OverlayHub"
                }
                Rectangle { width: 80; height: 4; color: "#ec2443"; anchors.horizontalCenter: parent.horizontalCenter }
                Text {
                    width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                    color: "#ffffff"; font.family: "Open Sans"; font.pixelSize: 18; textFormat: Text.PlainText
                    text: "L'habillage HTML de vos directs : logos, bandeaux, écrans, épreuves et scores, pilotés depuis un panel web, à http://<nom de la machine>.local."
                }
            }
        }
    }

    Slide {
        anchors.fill: parent

        Rectangle {
            anchors.fill: parent
            color: "#030030"
            Column {
                anchors.centerIn: parent
                width: parent.width * 0.8
                spacing: 24
                Text {
                    width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                    color: "#ffffff"; font.family: "Poppins"; font.weight: Font.DemiBold; font.pixelSize: 34
                    text: "La régie"
                }
                Rectangle { width: 80; height: 4; color: "#ec2443"; anchors.horizontalCenter: parent.horizontalCenter }
                Text {
                    width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                    color: "#ffffff"; font.family: "Open Sans"; font.pixelSize: 18; textFormat: Text.PlainText
                    text: "Ajoutez les adresses des overlays dans vMix (ou OBS) en navigateur, puis affichez et masquez chaque élément depuis l'onglet Régie."
                }
            }
        }
    }

    Slide {
        anchors.fill: parent

        Rectangle {
            anchors.fill: parent
            color: "#030030"
            Column {
                anchors.centerIn: parent
                width: parent.width * 0.8
                spacing: 24
                Text {
                    width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                    color: "#ffffff"; font.family: "Poppins"; font.weight: Font.DemiBold; font.pixelSize: 34
                    text: "Companion et Stream Deck"
                }
                Rectangle { width: 80; height: 4; color: "#ec2443"; anchors.horizontalCenter: parent.horizontalCenter }
                Text {
                    width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                    color: "#ffffff"; font.family: "Open Sans"; font.pixelSize: 18; textFormat: Text.PlainText
                    text: "Avec le composant Companion, chaque action du panel peut être posée sur une touche du Stream Deck."
                }
            }
        }
    }

    Slide {
        anchors.fill: parent

        Rectangle {
            anchors.fill: parent
            color: "#030030"
            Column {
                anchors.centerIn: parent
                width: parent.width * 0.8
                spacing: 24
                Text {
                    width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                    color: "#ffffff"; font.family: "Poppins"; font.weight: Font.DemiBold; font.pixelSize: 34
                    text: "Depuis le téléphone"
                }
                Rectangle { width: 80; height: 4; color: "#ec2443"; anchors.horizontalCenter: parent.horizontalCenter }
                Text {
                    width: parent.width; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                    color: "#ffffff"; font.family: "Open Sans"; font.pixelSize: 18; textFormat: Text.PlainText
                    text: "Scannez le QR code des Adresses du projet : le pilotage s'ouvre sur votre téléphone, sans compte."
                }
            }
        }
    }

    function onActivate() { presentation.currentSlide = 0; }
    function onLeave() {}
}
